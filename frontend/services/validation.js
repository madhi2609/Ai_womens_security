const EMAIL_PATTERN =
  /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+$/i;
const { getPasswordValidationMessage } = require("./passwordPolicy.cjs");
export { getPasswordValidationMessage };

export function isValidEmail(value) {
  if (typeof value !== "string") {
    return false;
  }

  const email = value.trim();
  const parts = email.split("@");
  const localPart = parts[0];
  return (
    email.length <= 254 &&
    parts.length === 2 &&
    localPart.length > 0 &&
    localPart.length <= 64 &&
    !localPart.startsWith(".") &&
    !localPart.endsWith(".") &&
    !localPart.includes("..") &&
    EMAIL_PATTERN.test(email)
  );
}

export function isValidIndianMobile(value) {
  if (typeof value !== "string") {
    return false;
  }

  const normalized = value.trim().replace(/[\s()-]/g, "");
  return /^(?:\+91)?[6-9]\d{9}$/.test(normalized);
}

export function normalizeIndianMobile(value) {
  if (!isValidIndianMobile(value)) {
    return null;
  }

  const mobile = value.trim().replace(/[\s()-]/g, "").replace(/^\+91/, "");
  return `+91${mobile}`;
}
