import { generateKeyPairSync, sign } from "node:crypto";
import { execFileSync } from "node:child_process";

const port = process.env.PGPORT || "28817";
const db = process.env.PGDATABASE || "postgres";
const adminUser = process.env.PGUSER || process.env.USER || process.env.USERNAME;
if (!adminUser) throw new Error("Could not determine the PostgreSQL cluster owner role.");
const user = "smh_owner_command";
const subjects = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
];

function assertion(subject) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const jwk = { ...publicKey.export({ format: "jwk" }), alg: "EdDSA", use: "sig" };
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "EdDSA", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    sub: subject, iat: now, nbf: now - 1, exp: now + 60, jti: 1,
  })).toString("base64url");
  const input = header + "." + payload;
  const signature = sign(null, Buffer.from(input), privateKey).toString("base64url");
  return { jwk: JSON.stringify(jwk), token: input + "." + signature };
}

function psql(sql, jwk) {
  const output = execFileSync("psql", ["-X", "-A", "-t", "-v", "ON_ERROR_STOP=1",
    "-v", "VERBOSITY=verbose",
    "-h", "127.0.0.1", "-p", port, "-U", user, "-d", db, "-c", sql], {
    encoding: "utf8",
    env: { ...process.env, PGOPTIONS: "-c pg_session_jwt.jwk=" + jwk },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  return output.split(new RegExp(String.fromCharCode(13) + "?" + String.fromCharCode(10))).map(x => x.trim()).filter(Boolean).at(-1) ?? "";
}

function expectSignatureRejection(sql, jwk) {
  try {
    psql(sql, jwk);
  } catch (error) {
    const diagnostic = String(error.stderr ?? "");
    // Pinned pg_session_jwt commit c4d015b739e13931ec6d86cca4483324f46e821e
    // maps Ed25519 signature verification failure to ERRCODE_CHECK_VIOLATION (SQLSTATE 23514).
    if (error.status === 0 || !diagnostic.includes("23514") ||
        !diagnostic.includes("invalid JWT signature")) {
      throw new Error("Expected SQLSTATE 23514 / invalid JWT signature; received a different failure.\n" + diagnostic);
    }
    return;
  }
  throw new Error("Expected authentication failure, but psql succeeded.");
}

const first = assertion(subjects[0]);
const second = assertion(subjects[1]);
const setup = execFileSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1",
  "-p", port, "-U", adminUser, "-d", db, "-c",
  "CREATE ROLE smh_owner_command LOGIN; GRANT CONNECT ON DATABASE " + db + " TO smh_owner_command;"], {
  encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
});
void setup;

const createExtension = execFileSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1",
  "-p", port, "-U", adminUser, "-d", db, "-c", "CREATE EXTENSION pg_session_jwt;"], {
  encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
});
void createExtension;

// The extension installs its helpers in a schema owned by the migration role.
// Grant only the schema/function access needed by this isolated test identity.
const grantExtensionAccess = execFileSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1",
  "-p", port, "-U", adminUser, "-d", db, "-c",
  "GRANT USAGE ON SCHEMA auth TO smh_owner_command; " +
  "GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO smh_owner_command;"], {
  encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
});
void grantExtensionAccess;

const initSql = (token) => {
  const forgedClaims = JSON.stringify({ sub: "33333333-3333-4333-8333-333333333333" });
  return "SELECT auth.init(); SELECT auth.jwt_session_init('" + token + "'); " +
    "SELECT set_config('request.jwt.claims', '" + forgedClaims + "', false); " +
    "SELECT auth.uid();";
};

const firstResult = psql(initSql(first.token), first.jwk);
if (firstResult !== subjects[0]) throw new Error("First client did not resolve its signed subject: " + firstResult);

const secondResult = psql(initSql(second.token), second.jwk);
if (secondResult !== subjects[1]) throw new Error("Second client did not resolve its signed subject: " + secondResult);

expectSignatureRejection(initSql(second.token), first.jwk);

console.log("PASS: same database role authenticated assertions under two client-selected startup JWKs.");
console.log("PASS: a token signed by JWK B was rejected when the connection supplied JWK A.");
console.log("PASS: mutable request.jwt.claims did not override the JWK-verified subject.");
console.log("SECURITY FINDING: the database credential holder can choose the startup JWK on this PostgreSQL deployment.");
