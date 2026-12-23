import test from "node:test";
import assert from "node:assert/strict";
import { planMigrations } from "../scripts/run-migrations.mjs";

const source = [
  { version: 1, name: "core_schema" },
  { version: 2, name: "role_registration_requests" },
  { version: 3, name: "single_role_per_account" },
  { version: 4, name: "restrict_customer_role_helper" },
];

test("plans all migrations for a clean Neon Auth database", () => {
  const plan = planMigrations(source, []);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.pending.map((m) => m.version), [1, 2, 3, 4]);
});

test("plans only unapplied contiguous migrations", () => {
  const plan = planMigrations(source, [
    { version: 1, name: "core_schema" },
    { version: 2, name: "role_registration_requests" },
    { version: 3, name: "single_role_per_account" },
  ]);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.pending.map((m) => m.version), [4]);
});

test("rejects applied migration name drift", () => {
  const plan = planMigrations(source, [{ version: 2, name: "unexpected_name" }]);
  assert.equal(plan.ok, false);
  assert.match(plan.errors.join(" "), /name drift/);
});

test("rejects unknown database migration versions", () => {
  const plan = planMigrations(source, [{ version: 9, name: "untracked" }]);
  assert.equal(plan.ok, false);
  assert.match(plan.errors.join(" "), /source file is missing/);
});

test("rejects gaps in applied history before applying pending files", () => {
  const plan = planMigrations(source, [
    { version: 1, name: "core_schema" },
    { version: 3, name: "single_role_per_account" },
  ]);
  assert.equal(plan.ok, false);
});
