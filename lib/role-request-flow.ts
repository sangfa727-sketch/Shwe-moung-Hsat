import type { OAuthAppContext } from "./oauth-routes";

export interface RoleRequestState {
  requested_role: string;
  status: string;
}

/**
 * A Customer may continue a role application only when the callback intent
 * explicitly matches, or a server-persisted pending/rejected request matches.
 * Approval must be reflected in the persisted role before entering the shell.
 */
export function canContinueRoleRequest(
  currentRole: string,
  appContext: OAuthAppContext,
  intent: string | null,
  request: RoleRequestState | null,
): boolean {
  if (currentRole !== "customer") return false;
  if (request) {
    return request.requested_role === appContext
      && (request.status === "pending" || request.status === "rejected");
  }
  return intent === appContext;
}
