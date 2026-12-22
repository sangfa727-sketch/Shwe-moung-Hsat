/**
 * Server-backed Neon business workflows that are not implemented yet.
 * Keep these disabled until their API, tenant authorization, and RLS gates pass.
 */
export const NEON_OPERATIONAL_WORKFLOW_CAPABILITIES = {
  shopManagement: false,
  riderDelivery: false,
} as const;

export type NeonOperationalWorkflow = keyof typeof NEON_OPERATIONAL_WORKFLOW_CAPABILITIES;

export function isNeonOperationalWorkflowReadOnly(workflow: NeonOperationalWorkflow): boolean {
  return !NEON_OPERATIONAL_WORKFLOW_CAPABILITIES[workflow];
}
