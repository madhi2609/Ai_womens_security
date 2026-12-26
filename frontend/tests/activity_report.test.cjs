const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildActivityCsv,
  buildActivityReportHtml,
  fetchAllActivityHistory,
  reportFilename,
} = require("../utils/activityReport");

test("CSV includes the requested activity columns, details, and quoted values", () => {
  const csv = buildActivityCsv([{
    activity_type: "incident",
    description: 'Report, "follow up"',
    occurred_at: "2026-11-03T10:30:00.000Z",
    status: "recorded",
    metadata: { evidence_available: true },
  }]);
  assert.ok(csv.startsWith("\uFEFF\"Activity Type\",\"Title\",\"Date\",\"Time\",\"Status\",\"Details\""));
  assert.match(csv, /"Incident Report","Report, ""follow up"""/);
  assert.match(csv, /"recorded","Evidence attached"/);
});

test("CSV avoids spreadsheet formula execution and handles empty history", () => {
  const csv = buildActivityCsv([{ activity_type: "chatbot", description: "=HYPERLINK(\"x\")", occurred_at: null }]);
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
  assert.equal(buildActivityCsv([]).split("\r\n").length, 1);
});

test("PDF report contains branding, generation date, filtered summary, and escaped records", () => {
  const html = buildActivityReportHtml([{
    activity_type: "sos", description: "<script>alert(1)</script>", occurred_at: "2026-11-03T10:30:00Z", status: "recorded", metadata: {},
  }], {
    generatedAt: new Date("2026-11-03T11:00:00Z"), logoDataUri: "data:image/jpeg;base64,abc", filters: { type: "sos" },
  });
  assert.match(html, /SafeSteps/);
  assert.match(html, /data:image\/jpeg;base64,abc/);
  assert.match(html, /Generated:/);
  assert.match(html, /SOS/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
});

test("export retrieves every matching history page and preserves filters", async () => {
  const requests = [];
  const result = await fetchAllActivityHistory(async (query) => {
    requests.push(query);
    const start = query.offset;
    const end = Math.min(start + query.limit, 205);
    return { items: Array.from({ length: end - start }, (_, index) => ({ id: start + index })), total: 205 };
  }, { type: "sos", dateFrom: "from", dateTo: "to" });
  assert.equal(result.length, 205);
  assert.deepEqual(requests.map(({ offset, limit }) => [offset, limit]), [[0, 100], [100, 100], [200, 100]]);
  assert.ok(requests.every((query) => query.type === "sos" && query.dateFrom === "from" && query.dateTo === "to"));
});

test("report filenames include a meaningful local report date", () => {
  assert.equal(reportFilename("pdf", new Date(2026, 10, 3, 14, 5, 9)), "safesteps-activity-history-2026-11-03-140509.pdf");
});
