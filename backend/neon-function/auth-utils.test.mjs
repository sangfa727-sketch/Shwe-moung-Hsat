import { describe, expect, it } from "vitest";
import { generateKeyPair, SignJWT } from "jose";
import { createAuthenticator } from "./auth-utils.mjs";

const issuer = "https://auth.example.test";
const subject = "123e4567-e89b-42d3-a456-426614174000";

async function fixture() {
  const { publicKey, privateKey } = await generateKeyPair("EdDSA");
  const authenticate = createAuthenticator({
    issuer,
    audience: issuer,
    jwks: async () => publicKey,
  });
  const token = async (claims = {}, key = privateKey, audience = issuer) => new SignJWT({
    name: "Test Customer",
    ...claims,
  }).setProtectedHeader({ alg: "EdDSA" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(subject)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key);
  return { authenticate, token, privateKey };
}

function request(jwt) {
  return new Request("https://api.example.test/v1/me", {
    headers: jwt ? { authorization: `Bearer ${jwt}` } : {},
  });
}

describe("createAuthenticator", () => {
  it("accepts a correctly signed EdDSA token with matching issuer, audience, and UUID subject", async () => {
    const f = await fixture();
    const jwt = await f.token();
    await expect(f.authenticate(request(jwt))).resolves.toEqual({
      id: subject,
      name: "Test Customer",
      jwtClaims: expect.objectContaining({
        sub: subject,
        iss: issuer,
        aud: issuer,
        exp: expect.any(Number),
      }),
    });
  });

  it("rejects a missing bearer token", async () => {
    const f = await fixture();
    await expect(f.authenticate(request(null))).resolves.toBeNull();
  });

  it("rejects a token with the wrong audience", async () => {
    const f = await fixture();
    const jwt = await f.token({}, f.privateKey, "https://other.example.test");
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });

  it("rejects a correctly signed token without an expiration claim", async () => {
    const f = await fixture();
    const jwt = await new SignJWT({ name: "Test Customer" })
      .setProtectedHeader({ alg: "EdDSA" })
      .setIssuer(issuer)
      .setAudience(issuer)
      .setSubject(subject)
      .setIssuedAt()
      .sign(f.privateKey);
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });

  it("rejects a token without an audience claim", async () => {
    const f = await fixture();
    const jwt = await new SignJWT({ name: "Test Customer" })
      .setProtectedHeader({ alg: "EdDSA" })
      .setIssuer(issuer)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(f.privateKey);
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });

  it("rejects a token signed by an untrusted key", async () => {
    const f = await fixture();
    const { privateKey: attackerKey } = await generateKeyPair("EdDSA");
    const jwt = await f.token({}, attackerKey);
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });

  it("rejects a token with a different issuer", async () => {
    const f = await fixture();
    const jwt = await new SignJWT({ name: "Test Customer" })
      .setProtectedHeader({ alg: "EdDSA" })
      .setIssuer("https://auth.example.test/project/auth")
      .setAudience(issuer)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(f.privateKey);
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });

  it("rejects expired tokens", async () => {
    const f = await fixture();
    const now = Math.floor(Date.now() / 1000);
    const jwt = await new SignJWT({ name: "Test Customer" })
      .setProtectedHeader({ alg: "EdDSA" })
      .setIssuer(issuer)
      .setAudience(issuer)
      .setSubject(subject)
      .setIssuedAt(now - 120)
      .setExpirationTime(now - 60)
      .sign(f.privateKey);
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });

  it("rejects a non-UUID subject even when the signature and claims are valid", async () => {
    const f = await fixture();
    const jwt = await new SignJWT({ name: "Test Customer" })
      .setProtectedHeader({ alg: "EdDSA" })
      .setIssuer(issuer)
      .setAudience(issuer)
      .setSubject("not-a-uuid")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(f.privateKey);
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });

  it("rejects algorithms other than EdDSA", async () => {
    const f = await fixture();
    const { privateKey: rsaKey } = await generateKeyPair("RS256");
    const jwt = await new SignJWT({ name: "Test Customer" })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(issuer)
      .setAudience(issuer)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(rsaKey);
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });
});
