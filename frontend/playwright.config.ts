import { defineConfig, devices } from '@playwright/test'

const port = process.env.E2E_PORT || '4173'
const isLiveApi = process.env.E2E_LIVE_API === '1'
const baseURL = process.env.E2E_BASE_URL || `http://127.0.0.1:${port}`

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '::1']

function mergeLoopbackNoProxy(existing: string | undefined): string {
  const entries = new Set(
    (existing ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  )
  for (const host of LOOPBACK_HOSTS) {
    entries.add(host)
  }
  return Array.from(entries).join(',')
}

function isLoopbackUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url)
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1'
  } catch {
    return false
  }
}

const mergedNoProxy = mergeLoopbackNoProxy(process.env.NO_PROXY ?? process.env.no_proxy)
process.env.NO_PROXY = mergedNoProxy
process.env.no_proxy = mergedNoProxy

const targetsLoopback = isLoopbackUrl(baseURL)
if (targetsLoopback) {
  delete process.env.HTTP_PROXY
  delete process.env.HTTPS_PROXY
  delete process.env.http_proxy
  delete process.env.https_proxy
}

const webServerEnv: Record<string, string> = {}
for (const [key, value] of Object.entries(process.env)) {
  if (value !== undefined) {
    webServerEnv[key] = value
  }
}
webServerEnv.NO_PROXY = mergedNoProxy
webServerEnv.no_proxy = mergedNoProxy
if (targetsLoopback) {
  delete webServerEnv.HTTP_PROXY
  delete webServerEnv.HTTPS_PROXY
  delete webServerEnv.http_proxy
  delete webServerEnv.https_proxy
}
if (!isLiveApi && !webServerEnv.VITE_GOOGLE_CLIENT_ID) {
  webServerEnv.VITE_GOOGLE_CLIENT_ID = 'e2e-google-client-id.apps.googleusercontent.com'
}

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: 2,
  reporter: process.env.CI ? 'line' : 'list',
  use: {
    baseURL,
    navigationTimeout: 45_000,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
      ],
    },
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: isLiveApi
          ? `npm run dev -- --host 127.0.0.1 --port ${port}`
          : `npm run build && npm run preview -- --host 127.0.0.1 --port ${port}`,
        url: `http://127.0.0.1:${port}`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        env: webServerEnv,
      },
})
