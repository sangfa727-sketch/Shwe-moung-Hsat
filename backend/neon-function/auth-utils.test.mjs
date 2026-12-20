import { describe, expect, it } from "vitest";
import { generateKeyPair, SignJWT } from "jose";
import { createAuthenticator } from "./auth-utils.mjs";

const issuer = "https://auth.example.test";
const subject = "123e4567-e89b-42d3-a456-426614174000";

async function fixture(overrides = {}) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const authenticate = createAuthenticator({
    issuer,
    jwks: async () => publicKey,
  });
  const token = async (claims = {}, key = privateKey) => new SignJWT({
    name: "Test Customer",
    ...claims,
  }).setProtectedHeader({ alg: "RS256" })
    .setIssuer(issuer)
    .setSubject(subject)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key);
  return { authenticate, token, publicKey, privateKey, ...overrides };
}

function request(jwt) {
  return new Request("https://api.example.test/v1/me", {
    headers: jwt ? { authorization: `Bearer ${jwt}` } : {},
  });
}

describe("createAuthenticator", () => {
  it("accepts a correctly signed token with matching issuer and UUID subject", async () => {
    const f = await fixture();
    const jwt = await f.token();
    await expect(f.authenticate(request(jwt))).resolves.toEqual({
      id: subject,
      name: "Test Customer",
    });
  });

  it("rejects a missing bearer token", async () => {
    const f = await fixture();
    await expect(f.authenticate(request(null))).resolves.toBeNull();
  });

  it("accepts Neon Managed Auth EdDSA tokens", async () => {
    const { publicKey, privateKey } = await generateKeyPair("EdDSA");
    const authenticate = createAuthenticator({ issuer, jwks: async () => publicKey });
    const jwt = await new SignJWT({ name: "Neon Customer" })
      .setProtectedHeader({ alg: "EdDSA" })
      .setIssuer(issuer)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    await expect(authenticate(request(jwt))).resolves.toEqual({
      id: subject,
      name: "Neon Customer",
    });
  });

  it("rejects a token signed by an untrusted key", async () => {
    const f = await fixture();
    const { privateKey: attackerKey } = await generateKeyPair("RS256");
    const jwt = await f.token({}, attackerKey);
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });

  it("rejects a token with a different issuer", async () => {
    const f = await fixture();
    const jwt = await new SignJWT({ name: "Test Customer" })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer("https://auth.example.test/project/auth")
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(f.privateKey);
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });

  it("rejects expired tokens", async () => {
    const f = await fixture();
    const jwt = await new SignJWT({ name: "Test Customer" })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(issuer)
      .setSubject(subject)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 120)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(f.privateKey);
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });

  it("rejects a non-UUID subject even when the signature is valid", async () => {
    const f = await fixture();
    const jwt = await new SignJWT({ name: "Test Customer" })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(issuer)
      .setSubject("not-a-uuid")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(f.privateKey);
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });

  it("does not accept unsupported signing algorithms", async () => {
    const f = await fixture();
    const jwt = await new SignJWT({ name: "Test Customer" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(issuer)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode("attacker-secret"));
    await expect(f.authenticate(request(jwt))).resolves.toBeNull();
  });
});
