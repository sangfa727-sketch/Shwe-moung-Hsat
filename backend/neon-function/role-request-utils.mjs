export function isCustomerOnlyRoleSet(roles) {
  return Array.isArray(roles) && roles.length === 1 && roles[0] === "customer";
}
