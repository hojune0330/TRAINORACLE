import { defineConfig, devices } from "@playwright/test"

const port = Number(process.env.PLAYWRIGHT_PORT ?? "4178")
const baseURL = `http://127.0.0.1:${port}`
export default defineConfig({
  testDir: "./e2e/wearable-return",
  testMatch: "**/*.browser.ts",
  outputDir: "./test-results/wearable-return",
  workers: 1,
  use: { baseURL },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "android-chromium", use: { ...devices["Pixel 5"] } },
    { name: "iphone-webkit", use: { ...devices["iPhone 13"] } },
  ],
  webServer: {
    command: `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    env: {
      VITE_ACCOUNT_PUBLIC_ENABLED: "true",
      VITE_SUPABASE_URL: "https://fixture.supabase.co",
      VITE_SUPABASE_ANON_KEY: "sb_publishable_wearable_return_fixture_only",
      VITE_PRIVACY_POLICY_URL: "https://trainoracle.io/privacy",
      VITE_PRIVACY_POLICY_VERSION: "2026-11-04",
      VITE_TERMS_OF_SERVICE_URL: "https://trainoracle.io/terms",
      VITE_TERMS_OF_SERVICE_VERSION: "2026-11-04",
    },
  },
})
