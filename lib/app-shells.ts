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

/** Only these roles may be selected during public account registration. */
export const PUBLIC_SIGNUP_ROLES = ["customer", "shop_owner", "rider"] as const;
export type PublicSignupRole = (typeof PUBLIC_SIGNUP_ROLES)[number];

/** Staff is provisioned by a Shop Owner; privileged roles are provisioned internally. */
export const ROLE_PROVISIONING: Readonly<Record<LogicalRole, "public_signup" | "shop_invitation" | "internal">> = {
  customer: "public_signup",
  shop_owner: "public_signup",
  shop_staff: "shop_invitation",
  rider: "public_signup",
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

/** Public signup never exposes Staff, Admin or Super Admin. */
export function isPublicSignupRole(value: string): value is PublicSignupRole {
  return (PUBLIC_SIGNUP_ROLES as readonly string[]).includes(value);
}
