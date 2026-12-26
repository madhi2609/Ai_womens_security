const test = require("node:test");
const assert = require("node:assert/strict");

const {
  activityDateRangeToIso,
  formatActivityDate,
  isBeforeStartDate,
  parseLocalDate,
  toDateKey,
} = require("../utils/activityDates");

test("selected calendar dates display in DD/MM/YYYY and retain local date keys", () => {
  const date = parseLocalDate("2026-03-07");
  assert.equal(formatActivityDate("2026-03-07"), "07/03/2026");
  assert.equal(toDateKey(date), "2026-03-07");
  assert.equal(formatActivityDate("2026-02-30"), "");
});

test("end calendar disables dates earlier than the selected start date", () => {
  assert.equal(isBeforeStartDate(parseLocalDate("2026-03-06"), "2026-03-07"), true);
  assert.equal(isBeforeStartDate(parseLocalDate("2026-03-07"), "2026-03-07"), false);
  assert.equal(isBeforeStartDate(parseLocalDate("2026-03-08"), "2026-03-07"), false);
  assert.equal(isBeforeStartDate(parseLocalDate("2026-03-06"), ""), false);
});

test("empty dates leave activity history unbounded and selected dates produce a full-day range", () => {
  assert.deepEqual(activityDateRangeToIso("", ""), { dateFrom: undefined, dateTo: undefined });
  const range = activityDateRangeToIso("2026-03-07", "2026-03-09");
  assert.equal(new Date(range.dateFrom).getHours(), 0);
  assert.equal(new Date(range.dateTo).getHours(), 23);
  assert.equal(new Date(range.dateTo).getMinutes(), 59);
  assert.equal(new Date(range.dateTo).getSeconds(), 59);
});
