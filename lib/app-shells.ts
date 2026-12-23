/**
 * Canonical role-to-app-shell policy.
 *
 * This is a shared UI contract only. The Neon API must independently enforce
 * the same role, membership and permission checks before protected data/actions
 * are exposed. Never treat this client-side mapping as authorization.
 */
export type LogicalRole =
  | "customer"
  | "shop_owner"
  | "shop_staff"
  | "rider"
  | "admin"
  | "super_admin";

export type AppShell = "customer" | "shop" | "rider" | "internal_admin";

/** Public self-registration is limited to Customer accounts. */
export const PUBLIC_SIGNUP_ROLES = ["customer"] as const;
export type PublicSignupRole = (typeof PUBLIC_SIGNUP_ROLES)[number];

/** Staff is provisioned by a Shop Owner; privileged roles are provisioned internally. */
export const ROLE_PROVISIONING: Readonly<Record<LogicalRole, "public_signup" | "shop_invitation" | "internal">> = {
  customer: "public_signup",
  shop_owner: "internal",
  shop_staff: "shop_invitation",
  rider: "internal",
  admin: "internal",
  super_admin: "internal",
};

const ROLE_SHELL: Readonly<Record<LogicalRole, AppShell>> = {
  customer: "customer",
  shop_owner: "shop",
  shop_staff: "shop",
  rider: "rider",
  admin: "internal_admin",
  super_admin: "internal_admin",
};

export function shellForRole(role: LogicalRole): AppShell {
  return ROLE_SHELL[role];
}

/** A role can enter only its assigned shell; no implicit cross-shell access. */
export function canEnterShell(role: LogicalRole, shell: AppShell): boolean {
  return ROLE_SHELL[role] === shell;
}

/** Multi-role accounts must choose only among shells backed by assigned roles. */
export function availableShells(roles: readonly LogicalRole[]): AppShell[] {
  const shells = new Set<AppShell>();
  for (const role of roles) shells.add(shellForRole(role));
  return [...shells];
}

/** Public signup exposes Customer only; every other role is controlled provisioning. */
export function isPublicSignupRole(value: string): value is PublicSignupRole {
  return (PUBLIC_SIGNUP_ROLES as readonly string[]).includes(value);
}


/**
 * Parse the single active role returned by the trusted API. Missing, duplicate,
 * multi-role, unknown, or malformed assignments fail closed; never infer Customer
 * as a permanent base role for non-Customer accounts.
 */
export type PersistedAppRole = Extract<LogicalRole, "customer" | "shop_owner" | "rider" | "admin">;

const PERSISTED_APP_ROLES: readonly PersistedAppRole[] = [
  "customer",
  "shop_owner",
  "rider",
  "admin",
];

export function parsePersistedRoles(value: unknown): PersistedAppRole[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("No active application role is assigned");
  }

  if (value.length !== 1) {
    throw new Error("Exactly one active application role must be assigned");
  }

  const roles: PersistedAppRole[] = [];
  for (const candidate of value) {
    if (typeof candidate !== "string"
      || !(PERSISTED_APP_ROLES as readonly string[]).includes(candidate)) {
      throw new Error("Unsupported application role assignment");
    }
    const role = candidate as PersistedAppRole;
    if (!roles.includes(role)) roles.push(role);
  }

  return roles;
}


/** Resolve app-route access only from one valid active application role. */
export function hasAppContextRole(
  roles: readonly string[],
  appContext: "customer" | "shop_owner" | "rider",
): boolean {
  if (roles.length !== 1) return false;
  const [role] = roles;
  if (appContext === "customer") return role === "customer";
  if (appContext === "shop_owner") return role === "shop_owner";
  return role === "rider";
}
