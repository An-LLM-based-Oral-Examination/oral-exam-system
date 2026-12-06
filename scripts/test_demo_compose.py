"""Validate the resolved demo deployment without starting containers or reading .env."""

from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import unittest


REPO_ROOT = Path(__file__).resolve().parent.parent
MIB = 1024 * 1024


def resolve_compose(*overrides):
    environment = os.environ.copy()
    environment.update(
        POSTGRES_USER="compose_test_user",
        POSTGRES_PASSWORD="compose_test_password",
        POSTGRES_DB="compose_test_db",
        JWT_SIGNING_KEY="compose_validation_key_with_at_least_32_characters",
        GRADING_MAX_PARALLELISM="12",
    )
    command = [
        "docker", "compose", "--project-name", "oralexam-demo-validation",
        "--env-file", str(REPO_ROOT / ".env.example"),
        "-f", str(REPO_ROOT / "docker-compose.yml"),
    ]
    for override in overrides:
        command.extend(["-f", str(REPO_ROOT / override)])
    command.extend(["config", "--format", "json"])
    result = subprocess.run(
        command, cwd=REPO_ROOT, env=environment, capture_output=True,
        text=True, encoding="utf-8", timeout=30, check=False,
    )
    if result.returncode != 0:
        # Resolved output and stderr can contain credentials from environment variables.
        raise RuntimeError(f"Compose config validation failed with exit code {result.returncode}.")
    return json.loads(result.stdout)


class DemoComposeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.production = resolve_compose("docker-compose.prod.yml")
        cls.demo = resolve_compose("docker-compose.prod.yml", "docker-compose.demo.yml")

    def test_container_memory_budget_leaves_host_headroom(self):
        services = self.demo["services"]
        self.assertEqual(set(services), {"postgres", "web-api", "frontend"})
        total_limit = sum(int(service["mem_limit"]) for service in services.values())
        self.assertLessEqual(total_limit, 3 * 1024 * MIB)
        for name, service in services.items():
            with self.subTest(service=name):
                resources = service["deploy"]["resources"]
                self.assertEqual(int(service["mem_limit"]), int(resources["limits"]["memory"]))
                self.assertEqual(int(service["mem_reservation"]), int(resources["reservations"]["memory"]))
                self.assertLess(int(service["mem_reservation"]), int(service["mem_limit"]))
                self.assertLessEqual(float(resources["limits"]["cpus"]), 2)

    def test_both_workers_are_bounded_despite_production_environment(self):
        environment = self.demo["services"]["web-api"]["environment"]
        self.assertEqual(environment["GradingQueue__MaxDegreeOfParallelism"], "2")
        self.assertEqual(environment["OfficialExamGradingQueue__MaxDegreeOfParallelism"], "2")
        self.assertEqual(
            self.production["services"]["web-api"]["environment"]["GradingQueue__MaxDegreeOfParallelism"],
            "12",
        )

    def test_connection_pool_fits_postgres_with_administrative_headroom(self):
        services = self.demo["services"]
        connection = services["web-api"]["environment"]["ConnectionStrings__DefaultConnection"]
        settings = dict(entry.split("=", 1) for entry in connection.split(";"))
        command = services["postgres"]["command"]
        options = dict(command[index + 1].split("=", 1) for index, value in enumerate(command) if value == "-c")
        minimum = int(settings["Minimum Pool Size"])
        maximum = int(settings["Maximum Pool Size"])
        self.assertEqual(settings["Host"], "postgres")
        self.assertEqual(minimum, 10)
        self.assertLess(minimum, maximum)
        self.assertLessEqual(maximum, 40)
        self.assertLess(maximum, int(options["max_connections"]))
        self.assertEqual(options["shared_buffers"], "256MB")
        self.assertEqual(options["work_mem"], "4MB")

    def test_security_timing_images_volumes_and_health_checks_are_preserved(self):
        resource_keys = {"command", "mem_limit", "mem_reservation", "deploy", "environment"}
        tuned_environment = {
            "GradingQueue__MaxDegreeOfParallelism",
            "OfficialExamGradingQueue__MaxDegreeOfParallelism",
            "ConnectionStrings__DefaultConnection",
        }
        for name, original in self.production["services"].items():
            current = self.demo["services"][name]
            with self.subTest(service=name):
                excluded = resource_keys | ({"volumes"} if name == "frontend" else set())
                self.assertEqual(
                    {key: value for key, value in original.items() if key not in excluded},
                    {key: value for key, value in current.items() if key not in excluded},
                )
                self.assertEqual(
                    {key: value for key, value in original.get("environment", {}).items() if key not in tuned_environment},
                    {key: value for key, value in current.get("environment", {}).items() if key not in tuned_environment},
                )
        self.assertEqual(self.production["volumes"], self.demo["volumes"])
        self.assertEqual(self.production["networks"], self.demo["networks"])
        frontend_mounts = {mount["target"]: mount for mount in self.demo["services"]["frontend"]["volumes"]}
        self.assertEqual(frontend_mounts["/etc/letsencrypt"]["source"], "/opt/oralexam/tls")
        self.assertTrue(frontend_mounts["/etc/letsencrypt"]["read_only"])

    def test_postgres_and_api_remain_bound_to_loopback(self):
        services = self.demo["services"]
        for name in ("postgres", "web-api"):
            ports = services[name]["ports"]
            self.assertGreater(len(ports), 0)
            for port in ports:
                self.assertEqual(port["host_ip"], "127.0.0.1")
        frontend_ports = {int(port["published"]) for port in services["frontend"]["ports"]}
        self.assertEqual(frontend_ports, {80, 443})


if __name__ == "__main__":
    unittest.main(verbosity=2)
