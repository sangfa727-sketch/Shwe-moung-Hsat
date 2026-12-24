# Customer Bootstrap HMAC Key Operations

The Customer role bootstrap uses a dedicated HMAC-SHA256 key. This key is separate
from the RLS signed-context key, the Neon API key, the Neon Auth JWT signing keys,
and GitHub Actions credentials.

## Runtime configuration

The API runtime must receive these environment variables:

- CUSTOMER_BOOTSTRAP_KEY_ID — key identifier matching one enabled row in
  private.customer_bootstrap_secrets.key_id.
- CUSTOMER_BOOTSTRAP_HMAC_KEY — canonical unpadded Base64URL encoding of the same
  random secret bytes stored in the database.

The secret must contain at least 256 bits. Do not place it in source code, migration
SQL, a committed .env file, client-side configuration, logs, or test fixtures. Do not
reuse NEON_API_KEY or the RLS context signing key.

## Database key record

A privileged database operator must provision the matching key row after migration
0006 has been reviewed and applied to the intended branch. Store the decoded secret
as bytea and set both expected_issuer and expected_audience to the exact
new URL(NEON_AUTH_BASE_URL).origin value used by the API. Set a bounded not_before /
not_after validity window and keep the key disabled until the runtime configuration
is ready.

Use a parameterized database client to insert or rotate the secret. Never paste the
secret into a SQL editor history or commit it as a migration literal. The API runtime
and database row must use the same key bytes and key ID.

## Key generation and rotation

Generate at least 32 random bytes using a cryptographically secure random generator,
then encode them as unpadded Base64URL. Generate a new key ID for each rotation.

For rotation:
1. Provision the new disabled database key row.
2. Configure the new key ID and secret in the API runtime's secret manager.
3. Roll out the API runtime and verify signed bootstrap against the matching branch.
4. Enable the new database key and disable the old key after all runtime instances
   have switched. Bootstrap tokens are valid for at most 30 seconds.
5. Verify that the old key can no longer authorize a bootstrap.

Do not apply a database key or change runtime secrets in Production as part of a
source-code commit. Those are separate privileged operations requiring a target-
specific preflight and explicit approval.

## Deployment gate

The signed API integration is not deployable until all of the following are true:

- Migration 0006 is applied to the same Neon branch used by the API runtime.
- The runtime identity is smh_api_runtime.
- The matching HMAC key row exists, is enabled, and has the correct issuer/audience.
- CUSTOMER_BOOTSTRAP_KEY_ID and CUSTOMER_BOOTSTRAP_HMAC_KEY are configured in the API
  runtime secret manager.
- The Node unit tests, API integration tests, SQL positive/negative tests, and actual
  Neon runtime end-to-end tests pass.
- The exact commit has successful CI and a full diff/security review.

This document intentionally contains no live credentials or SQL values.
