import type { OAuthAppContext } from "./oauth-routes";

export interface RoleRequestState {
  requested_role: string;
  status: string;
}

/**
 * Role-request onboarding is available only to an account whose sole persisted
 * role is Customer. This mirrors the server's transaction-time eligibility
 * check; client routing is UX only and the API remains authoritative.
 */
export function canContinueRoleRequest(
  currentRoles: string | readonly string[],
  appContext: OAuthAppContext,
  intent: string | null,
  request: RoleRequestState | null,
): boolean {
  const roles = typeof currentRoles === "string" ? [currentRoles] : currentRoles;
  if (roles.length !== 1 || roles[0] !== "customer") return false;
  if (request?.status === "pending") return request.requested_role === appContext;
  if (request?.requested_role === appContext && request.status === "approved") return false;
  return intent === appContext || (request?.requested_role === appContext && request.status === "rejected");
}
