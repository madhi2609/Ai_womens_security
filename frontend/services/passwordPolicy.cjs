function getPasswordValidationMessage(password) {
  const value = typeof password === "string" ? password : "";
  const requirements = [];
  if (value.length < 8) requirements.push("at least 8 characters");
  if (!/[A-Z]/.test(value)) requirements.push("one uppercase letter");
  if (!/[a-z]/.test(value)) requirements.push("one lowercase letter");
  if (!/[0-9]/.test(value)) requirements.push("one number");
  if (!/[^A-Za-z0-9\s]/.test(value)) requirements.push("one special character");
  return requirements.length ? `Password must contain ${requirements.join(", ")}.` : "";
}

function getPasswordConfirmationMessage(password, confirmation) {
  return password === confirmation ? "" : "New password confirmation does not match.";
}

module.exports = { getPasswordValidationMessage, getPasswordConfirmationMessage };
