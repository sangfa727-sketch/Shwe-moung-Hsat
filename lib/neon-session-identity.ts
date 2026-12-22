/** Fail closed when an API profile does not belong to the active Better Auth session. */
export function assertNeonProfileSessionIdentity(profileUserId: string, sessionUserId: string): void {
  if (!profileUserId || !sessionUserId || profileUserId !== sessionUserId) {
    throw new Error("Session/Profile identity mismatch");
  }
}
