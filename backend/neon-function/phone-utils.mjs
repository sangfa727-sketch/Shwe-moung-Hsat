const BURMESE_DIGITS = "၀၁၂၃၄၅၆၇၈၉";

/** Match the frontend Myanmar phone normalization contract. */
export function normalizePhone(raw) {
  let value = raw.replace(/[၀-၉]/g, (digit) => String(BURMESE_DIGITS.indexOf(digit)));
  value = value.replace(/[\\s\\-()]/g, "");
  if (value.startsWith("+95")) value = "0" + value.slice(3);
  else if (value.startsWith("95") && value.length >= 11) value = "0" + value.slice(2);
  return value;
}

/** Myanmar mobile numbers: 09 followed by 7–9 digits. */
export function isValidMyanmarPhone(raw) {
  return /^09\\d{7,9}$/.test(normalizePhone(raw));
}
