import { createRequire } from "node:module";

const moduleRoot = process.env.PLAYWRIGHT_MODULE_ROOT;
if (!moduleRoot) throw new Error("PLAYWRIGHT_MODULE_ROOT is required");
const require = createRequire(`${moduleRoot}/__e2e__.cjs`);
const { chromium } = require("playwright");

const email = process.env.E2E_TEST_EMAIL?.trim().toLowerCase();
const password = process.env.E2E_TEST_PASSWORD;
const baseURL = process.env.E2E_BASE_URL || "http://localhost:3000";

if (!email || !password) throw new Error("E2E_TEST_EMAIL and E2E_TEST_PASSWORD are required");
if (email !== "sangfa727@gmail.com") throw new Error("This read-only Owner E2E requires the designated Development App Owner account");

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();
const failures = [];
page.on("pageerror", (error) => failures.push(error.message));

try {
  await page.goto(baseURL, { waitUntil: "domcontentloaded" });
  await page.locator('input[type="email"]').waitFor({ state: "visible", timeout: 30000 });
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);

  const adminMe = page.waitForResponse((response) =>
    response.url().includes("/v1/me?context=admin") && response.status() === 200,
  { timeout: 45000 });

  await page.getByRole("button", { name: "ဝင်ရန်" }).click();
  const response = await adminMe;
  const payload = await response.json();

  if (!Array.isArray(payload.roles) || payload.roles.length !== 1 || payload.roles[0] !== "admin") {
    throw new Error("Owner must have exactly one app role: admin");
  }
  if (payload.authorities?.appOwner !== true) {
    throw new Error("Development account is not recognized as App Owner by the authenticated API");
  }
  if (!payload.user?.user_id) throw new Error("Authenticated /v1/me response has no user ID");

  await page.getByText(/Owner \/ Admin|Owner/).first().waitFor({ state: "visible", timeout: 30000 });
  if (failures.length) throw new Error("Browser runtime errors: " + failures.join("; "));

  console.log(JSON.stringify({
    result: "passed",
    checks: [
      "Neon Auth browser sign-in",
      "verified JWT authenticated /v1/me admin context",
      "single app role is admin",
      "App Owner authority is true",
      "Owner management UI is visible",
      "no uncaught browser page errors",
    ],
    userId: payload.user.user_id,
  }, null, 2));
} finally {
  await context.close();
  await browser.close();
}
