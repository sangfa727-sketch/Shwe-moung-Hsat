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
const diagnostics = { consoleErrors: [], pageErrors: [], requests: [], responses: [], failedRequests: [] };
const requestStartedAt = new WeakMap();
const safeUrl = (raw) => {
  try {
    const url = new URL(raw);
    return `${url.origin}${url.pathname}`;
  } catch {
    return "[unparseable URL]";
  }
};
const safeFailure = (request) => {
  const reason = request.failure()?.errorText ?? "unknown";
  const match = reason.match(/net::ERR_[A-Z_]+/);
  return match ? match[0] : "request-failed";
};

page.on("console", (message) => {
  if (message.type() === "error") diagnostics.consoleErrors.push("browser-console-error");
});
page.on("pageerror", (error) => diagnostics.pageErrors.push(error.name));
page.on("request", (request) => {
  const url = safeUrl(request.url());
  requestStartedAt.set(request, Date.now());
  if (/auth|sign-in|session|token|jwt/i.test(url) || url.includes("/v1/me")) {
    diagnostics.requests.push({ method: request.method(), url });
  }
});
page.on("response", (response) => {
  const url = safeUrl(response.url());
  if (/auth|sign-in|session|token|jwt/i.test(url) || url.includes("/v1/me")) {
    diagnostics.responses.push({ method: response.request().method(), status: response.status(), elapsedMs: Date.now() - (requestStartedAt.get(response.request()) ?? Date.now()), url });
  }
});
page.on("requestfailed", (request) => {
  const url = safeUrl(request.url());
  if (/auth|sign-in|session|token|jwt/i.test(url) || url.includes("/v1/me")) {
    diagnostics.failedRequests.push({ method: request.method(), url, elapsedMs: Date.now() - (requestStartedAt.get(request) ?? Date.now()), reason: safeFailure(request) });
  }
});

try {
  await page.goto(baseURL, { waitUntil: "domcontentloaded" });
  await page.locator('input[type="email"]').waitFor({ state: "visible", timeout: 30000 });
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.getByTestId("neon-auth-submit").click();

  const authError = page.locator('[data-testid="neon-auth-card"] [role="alert"]').filter({ hasText: /\\S/ });
  const outcome = await Promise.race([
    page.waitForResponse((response) => response.url().includes("/v1/me?context=admin"), { timeout: 45000 })
      .then((response) => ({ type: "api", status: response.status(), response })),
    authError.waitFor({ state: "visible", timeout: 45000 })
      .then(async () => ({ type: "alert", message: (await authError.first().innerText()).slice(0, 500) })),
  ]).catch(() => ({ type: "timeout" }));

  if (outcome.type !== "api" || outcome.status !== 200) {
    const alertText = await authError.first().innerText().catch(() => "");
    console.error(JSON.stringify({
      result: "failed",
      stage: outcome.type === "alert" ? "authentication-ui-error" : outcome.type === "api" ? "authenticated-profile-api" : "no-profile-response-or-ui-alert",
      apiStatus: outcome.type === "api" ? outcome.status : null,
      alert: (outcome.message || alertText).slice(0, 500),
      diagnostics,
    }, null, 2));
    throw new Error("Owner E2E stopped before a successful authenticated /v1/me response");
  }

  const payload = await outcome.response.json();
  if (!Array.isArray(payload.roles) || payload.roles.length !== 1 || payload.roles[0] !== "admin") {
    throw new Error("Owner must have exactly one app role: admin");
  }
  if (payload.authorities?.appOwner !== true) {
    throw new Error("Development account is not recognized as App Owner by the authenticated API");
  }
  if (!payload.user?.user_id) throw new Error("Authenticated /v1/me response has no user ID");

  await page.getByText("Owner").first().waitFor({ state: "visible", timeout: 30000 });
  if (diagnostics.pageErrors.length) throw new Error("Browser runtime errors: " + diagnostics.pageErrors.join("; "));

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
    diagnostics,
  }, null, 2));
} finally {
  await context.close();
  await browser.close();
}
