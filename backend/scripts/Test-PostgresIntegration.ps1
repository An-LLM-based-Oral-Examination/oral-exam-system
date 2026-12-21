#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateRange(1, 20)]
    [int] $Iterations = 3,
    [ValidateSet('Debug', 'Release')]
    [string] $Configuration = 'Release',
    [string] $ResultsDirectory = '',
    [switch] $NoBuild,
    [switch] $NoRestore
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false

$scriptDir = if (-not [string]::IsNullOrWhiteSpace($PSScriptRoot)) {
    $PSScriptRoot
} else {
    Split-Path -Parent -LiteralPath $MyInvocation.MyCommand.Definition
}
if ([string]::IsNullOrWhiteSpace($ResultsDirectory)) {
    $ResultsDirectory = Join-Path $scriptDir '../../TestResults/integration'
}

$projectPath = Join-Path $scriptDir '../tests/OralExamination.IntegrationTests/OralExamination.IntegrationTests.csproj'
if (-not (Test-Path -LiteralPath $projectPath -PathType Leaf)) {
    throw "Integration test project not found: $projectPath"
}

# Never accept a database connection string: Testcontainers owns its disposable DB.
$dockerCommand = Get-Command docker -CommandType Application -ErrorAction Stop | Select-Object -First 1
$dockerStart = [System.Diagnostics.ProcessStartInfo]::new()
$dockerStart.FileName = $dockerCommand.Path
$dockerStart.Arguments = 'info --format "{{.ServerVersion}}"'
$dockerStart.UseShellExecute = $false
$dockerStart.CreateNoWindow = $true
$dockerStart.RedirectStandardOutput = $true
$dockerStart.RedirectStandardError = $true
$dockerProcess = [System.Diagnostics.Process]::new()
$dockerProcess.StartInfo = $dockerStart
try {
    [void] $dockerProcess.Start()
    $dockerOutput = $dockerProcess.StandardOutput.ReadToEndAsync()
    $dockerError = $dockerProcess.StandardError.ReadToEndAsync()
    if (-not $dockerProcess.WaitForExit(30000)) {
        $dockerProcess.Kill()
        throw 'Docker daemon readiness check exceeded 30 seconds.'
    }
    if ($dockerProcess.ExitCode -ne 0) {
        throw "Docker daemon is unavailable (exit $($dockerProcess.ExitCode)). Start Docker before running integration tests."
    }
    Write-Host "Docker daemon ready: $($dockerOutput.GetAwaiter().GetResult().Trim())"
    [void] $dockerError.GetAwaiter().GetResult()
}
finally {
    $dockerProcess.Dispose()
}

$runId = '{0}-{1}' -f [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ'), [Guid]::NewGuid().ToString('N')
$runDirectory = [System.IO.Path]::GetFullPath((Join-Path $ResultsDirectory $runId))
[void] (New-Item -ItemType Directory -Path $runDirectory)
$previousLogDirectory = [Environment]::GetEnvironmentVariable('OES_INTEGRATION_LOG_DIRECTORY', 'Process')
$previousNoProxy = [Environment]::GetEnvironmentVariable('NO_PROXY', 'Process')
$previousNoProxyLower = [Environment]::GetEnvironmentVariable('no_proxy', 'Process')

function Merge-LoopbackNoProxy {
    param([string] $Existing)
    $entries = [System.Collections.Generic.List[string]]::new()
    if (-not [string]::IsNullOrWhiteSpace($Existing)) {
        foreach ($part in ($Existing -split ',')) {
            $trimmed = $part.Trim()
            if (-not [string]::IsNullOrWhiteSpace($trimmed) -and -not $entries.Contains($trimmed)) {
                [void] $entries.Add($trimmed)
            }
        }
    }
    foreach ($loopback in @('localhost', '127.0.0.1', '::1')) {
        if (-not $entries.Contains($loopback)) {
            [void] $entries.Add($loopback)
        }
    }
    return ($entries -join ',')
}

$mergedNoProxy = Merge-LoopbackNoProxy -Existing $previousNoProxy
[Environment]::SetEnvironmentVariable('NO_PROXY', $mergedNoProxy, 'Process')
[Environment]::SetEnvironmentVariable('no_proxy', (Merge-LoopbackNoProxy -Existing $previousNoProxyLower), 'Process')

function Assert-TrxAllPassed {
    param(
        [Parameter(Mandatory)] [string] $TrxPath,
        [Parameter(Mandatory)] [string] $Label
    )
    if (-not (Test-Path -LiteralPath $TrxPath -PathType Leaf)) {
        throw "$Label produced no TRX ($TrxPath); refusing a zero-test pass."
    }
    [xml] $trx = Get-Content -LiteralPath $TrxPath -Raw
    $counters = $trx.SelectSingleNode('/*[local-name()="TestRun"]/*[local-name()="ResultSummary"]/*[local-name()="Counters"]')
    if ($null -eq $counters) { throw "$Label has no TRX test counters." }
    $total = [int] $counters.total
    $executed = [int] $counters.executed
    $passed = [int] $counters.passed
    $failed = [int] $counters.failed
    $skipped = [int] $counters.notExecuted
    if ($total -le 0 -or $executed -ne $total -or $passed -ne $total -or $failed -ne 0 -or $skipped -ne 0) {
        throw "$Label failed the no-skip/no-zero gate: total=$total executed=$executed passed=$passed failed=$failed skipped=$skipped."
    }
    return [pscustomobject]@{ Total = $total; Passed = $passed }
}

try {
    for ($iteration = 1; $iteration -le $Iterations; $iteration++) {
        $iterationDirectory = Join-Path $runDirectory "iteration-$iteration"
        [void] (New-Item -ItemType Directory -Path $iterationDirectory)
        $env:OES_INTEGRATION_LOG_DIRECTORY = $iterationDirectory

        # Pass 1: Functional PostgreSQL integration suite with Coverlet code coverage.
        $functionalArguments = @(
            'test', $projectPath,
            '--configuration', $Configuration,
            '--filter', 'Category=PostgresIntegration&FullyQualifiedName!~LoadTests',
            '--logger', 'trx;LogFileName=integration.trx',
            '--logger', 'console;verbosity=normal',
            '--collect', 'XPlat Code Coverage',
            '--results-directory', $iterationDirectory,
            '--diag', (Join-Path $iterationDirectory 'vstest-functional.log'),
            '--blame-hang-timeout', '5m',
            '--blame-hang-dump-type', 'none'
        )
        if ($NoBuild) { $functionalArguments += '--no-build' }
        if ($NoRestore) { $functionalArguments += '--no-restore' }

        Write-Host "PostgreSQL integration iteration $iteration/$Iterations (functional + coverage); evidence: $iterationDirectory"
        & dotnet @functionalArguments 2>&1 | Tee-Object -FilePath (Join-Path $iterationDirectory 'console.log')
        $functionalExitCode = $LASTEXITCODE
        if ($functionalExitCode -ne 0) {
            throw "Integration iteration $iteration (functional) failed: dotnet test exited $functionalExitCode. See $iterationDirectory"
        }

        $funcStats = Assert-TrxAllPassed -TrxPath (Join-Path $iterationDirectory 'integration.trx') -Label "Iteration $iteration (functional)"
        $coverageFiles = @(Get-ChildItem -LiteralPath $iterationDirectory -Filter 'coverage.cobertura.xml' -Recurse -File)
        if ($coverageFiles.Count -eq 0) {
            throw "Iteration $iteration produced no Cobertura coverage artifact."
        }

        # Pass 2: Concurrency/Load SLA tests without Coverlet instrumentation so p95 latency reflects real runtime.
        $loadArguments = @(
            'test', $projectPath,
            '--configuration', $Configuration,
            '--filter', 'Category=PostgresIntegration&FullyQualifiedName~LoadTests',
            '--logger', 'trx;LogFileName=load.trx',
            '--logger', 'console;verbosity=normal',
            '--results-directory', $iterationDirectory,
            '--diag', (Join-Path $iterationDirectory 'vstest-load.log'),
            '--blame-hang-timeout', '5m',
            '--blame-hang-dump-type', 'none',
            '--no-build',
            '--no-restore'
        )

        Write-Host "PostgreSQL integration iteration $iteration/$Iterations (load SLA, uninstrumented); evidence: $iterationDirectory"
        & dotnet @loadArguments 2>&1 | Tee-Object -FilePath (Join-Path $iterationDirectory 'console-load.log')
        $loadExitCode = $LASTEXITCODE
        if ($loadExitCode -ne 0) {
            throw "Integration iteration $iteration (load SLA) failed: dotnet test exited $loadExitCode. See $iterationDirectory"
        }

        $loadStats = Assert-TrxAllPassed -TrxPath (Join-Path $iterationDirectory 'load.trx') -Label "Iteration $iteration (load SLA)"
        $totalPassed = $funcStats.Passed + $loadStats.Passed
        $totalTests = $funcStats.Total + $loadStats.Total
        Write-Host "PASS iteration $iteration/${Iterations}: $totalPassed/$totalTests tests (functional=$($funcStats.Passed), load=$($loadStats.Passed)), zero failures/skips."
    }
    Write-Host "PASS: all $Iterations complete integration iterations succeeded. Evidence: $runDirectory"
}
finally {
    [Environment]::SetEnvironmentVariable('OES_INTEGRATION_LOG_DIRECTORY', $previousLogDirectory, 'Process')
    [Environment]::SetEnvironmentVariable('NO_PROXY', $previousNoProxy, 'Process')
    [Environment]::SetEnvironmentVariable('no_proxy', $previousNoProxyLower, 'Process')
}
