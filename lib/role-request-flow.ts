import type { OAuthAppContext } from "./oauth-routes";

export interface RoleRequestState {
  requested_role: string;
  status: string;
}

/**
 * A user with the Customer baseline may apply for an additional elevated role.
 * Existing unrelated roles do not block the application; an already-assigned
 * target role does. The server independently enforces this policy.
 */
export function canContinueRoleRequest(
  currentRoles: string | readonly string[],
  appContext: OAuthAppContext,
  intent: string | null,
  request: RoleRequestState | null,
): boolean {
  const roles = typeof currentRoles === "string" ? [currentRoles] : currentRoles;
  if (!roles.includes("customer") || roles.includes(appContext)) return false;
  if (request?.status === "pending") return request.requested_role === appContext;
  if (request?.requested_role === appContext && request.status === "approved") return false;
  return intent === appContext || (request?.requested_role === appContext && request.status === "rejected");
}
