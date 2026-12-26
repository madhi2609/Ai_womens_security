const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const sourcePath = path.join(__dirname, "..", "localization", "translations.js");
const source = fs.readFileSync(sourcePath, "utf8").replace("export function translate", "function translate");
const sandbox = {};
vm.runInNewContext(`${source}\nglobalThis.translate = translate;`, sandbox, { filename: sourcePath });
const translate = sandbox.translate;

const quickReplyKeys = [
  "chat.quickUnsafe",
  "chat.quickSos",
  "chat.quickContacts",
  "chat.quickTravel",
  "chat.quickHarassment",
  "chat.quickEvidence",
];

test("quick replies use the requested English wording", () => {
  assert.deepEqual(
    quickReplyKeys.map((key) => translate("en", key)),
    [
      "I feel unsafe. What should I do?",
      "How do I activate SOS?",
      "How can I manage emergency contacts?",
      "Help me plan a safer journey.",
      "How can I report harassment?",
      "How does the evidence portal work?",
    ]
  );
});

test("chat labels and quick replies are localized in Tamil and Kannada", () => {
  for (const language of ["ta", "kn"]) {
    for (const key of [...quickReplyKeys, "chat.title", "chat.cardTitle", "chat.cardDescription", "chat.ruleDescription", "chat.emergencyHelp", "chat.failed"]) {
      const value = translate(language, key);
      assert.notEqual(value, key, `${language} is missing ${key}`);
      assert.notEqual(value, translate("en", key), `${language} is using English for ${key}`);
    }
  }
});
