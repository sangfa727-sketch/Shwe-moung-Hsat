/**
 * Development-only authenticated API smoke test.
 * Uses a dedicated non-privileged Customer identity; never prints credentials or JWTs.
 */
import assert from "node:assert/strict";

const authUrl = (process.env.NEON_AUTH_URL ?? "").replace(/\/+$/, "");
const apiUrl = (process.env.NEON_API_URL ?? "").replace(/\/+$/, "");
const email = (process.env.E2E_CUSTOMER_TEST_EMAIL ?? "").trim().toLowerCase();
const password = process.env.E2E_CUSTOMER_TEST_PASSWORD ?? "";

assert(authUrl.startsWith("https://"), "NEON_AUTH_URL must be HTTPS");
assert(apiUrl.startsWith("https://"), "NEON_API_URL must be HTTPS");
assert(email && password, "E2E_CUSTOMER_TEST_EMAIL and E2E_CUSTOMER_TEST_PASSWORD are required");
assert(email !== "sangfa727@gmail.com", "The App Owner account is forbidden for this test");

const request = (url, init = {}) => fetch(url, {
  ...init,
  cache: "no-store",
  signal: AbortSignal.timeout(15_000),
});

const signIn = await request(`${authUrl}/sign-in/email`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password }),
});
assert.equal(signIn.status, 200, "Development Neon Auth email/password sign-in failed");

const setCookies = typeof signIn.headers.getSetCookie === "function"
  ? signIn.headers.getSetCookie()
  : [signIn.headers.get("set-cookie") ?? ""];
const cookie = setCookies
  .map((value) => value.split(";")[0])
  .filter(Boolean)
  .join("; ");
assert(cookie, "Neon Auth sign-in did not return a session cookie");

const session = await request(`${authUrl}/get-session`, {
  headers: { Cookie: cookie },
});
assert.equal(session.status, 200, "Neon Auth session restore failed");
const jwt = session.headers.get("set-auth-jwt");
assert(jwt && jwt.split(".").length === 3, "Neon Auth did not return a JWT in set-auth-jwt");

const api = (path, token = jwt) => request(`${apiUrl}${path}`, {
  headers: token ? { Authorization: `Bearer ${token}`, Accept: "application/json" } : { Accept: "application/json" },
});

const noToken = await api("/v1/me?context=customer", null);
assert.equal(noToken.status, 401, "Unauthenticated API request must be rejected");

const invalidToken = await api("/v1/me?context=customer", "invalid.jwt.token");
assert.equal(invalidToken.status, 401, "Malformed JWT must be rejected");

// Check privileged contexts before Customer bootstrap. This is read-only and
// ensures the supplied test identity is not an Admin, Shop Owner, or Rider.
for (const context of ["admin", "shop_owner", "rider"]) {
  const response = await api(`/v1/me?context=${context}`);
  assert.equal(response.status, 403, `Test identity unexpectedly has ${context} access`);
}

// Customer bootstrap is the only expected DB write in this test. It is scoped
// to the dedicated non-privileged test identity, never the App Owner.
const customerResponse = await api("/v1/me?context=customer");
assert.equal(customerResponse.status, 200, "Customer /v1/me did not accept the verified JWT");
const customer = await customerResponse.json();
assert.deepEqual(customer.roles, ["customer"], "Customer must have exactly one Customer role");
assert.equal(typeof customer.user?.user_id, "string", "Customer profile is missing user_id");
assert.notEqual(customer.authorities?.appOwner, true, "Customer test identity must not have App Owner authority");

const repeat = await api("/v1/me?context=customer");
assert.equal(repeat.status, 200, "Customer session/profile lookup was not repeatable");
const repeatBody = await repeat.json();
assert.equal(repeatBody.user.user_id, customer.user.user_id, "Customer identity changed between requests");

console.log("PASS: Neon Auth password sign-in");
console.log("PASS: session restore and verified JWT retrieval");
console.log("PASS: unauthenticated and malformed JWT rejection");
console.log("PASS: privileged-context denial for the test identity");
console.log("PASS: Customer role bootstrap and repeat lookup");
