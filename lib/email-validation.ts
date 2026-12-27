/** Lightweight client-side email shape validation; the Auth provider remains authoritative. */
export function isValidEmailAddress(value: string): boolean {
  return /^(?!.*\.\.)[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}
