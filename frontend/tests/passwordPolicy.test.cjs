const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getPasswordValidationMessage,
  getPasswordConfirmationMessage,
} = require("../services/passwordPolicy.cjs");

test("new password requires length, uppercase, lowercase, number, and special character", () => {
  assert.equal(getPasswordValidationMessage("SafePass9!"), "");
  assert.match(getPasswordValidationMessage("short"), /at least 8 characters/);
  assert.match(getPasswordValidationMessage("lowercase9!"), /one uppercase letter/);
  assert.match(getPasswordValidationMessage("UPPERCASE9!"), /one lowercase letter/);
  assert.match(getPasswordValidationMessage("NoNumber!!"), /one number/);
  assert.match(getPasswordValidationMessage("NoSpecial9"), /one special character/);
});

test("password confirmation must match exactly", () => {
  assert.equal(getPasswordConfirmationMessage("SafePass9!", "SafePass9!"), "");
  assert.notEqual(getPasswordConfirmationMessage("SafePass9!", "SafePass9"), "");
});
