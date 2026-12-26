const ACTIVITY_LABELS = {
  sos: "SOS",
  notification: "Notification",
  app_usage: "App Usage",
  incident: "Incident Report",
  emergency_contact: "Emergency Contact",
  chatbot: "Chatbot",
};

function localDateTime(value) {
  if (!value) return { date: "", time: "" };
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { date: "", time: "" };
  return { date: date.toLocaleDateString(), time: date.toLocaleTimeString() };
}

function activityDetails(item) {
  const metadata = item.metadata || {};
  switch (item.activity_type) {
    case "sos":
      return [
        metadata.activation_method && `Activation method: ${metadata.activation_method}`,
        `Location: ${metadata.location_available ? (metadata.location_url || "recorded") : "unavailable"}`,
        `Emergency SMS delivered: ${metadata.sms_delivered_count || 0} of ${metadata.sms_count || 0}`,
        "Resolution status is not tracked",
      ].filter(Boolean).join("; ");
    case "notification":
      return [
        metadata.title,
        metadata.message_available ? metadata.message : "Message content was not retained",
        metadata.delivered_at && `Delivered: ${new Date(metadata.delivered_at).toLocaleString()}`,
      ].filter(Boolean).join("; ");
    case "app_usage":
      return [
        metadata.foreground_seconds != null && `Foreground duration: ${metadata.foreground_seconds} seconds`,
        metadata.ended_at && `Ended: ${new Date(metadata.ended_at).toLocaleString()}`,
      ].filter(Boolean).join("; ");
    case "incident":
      return `Evidence ${metadata.evidence_available ? "attached" : "not attached"}`;
    case "emergency_contact":
      return "Contact details hidden for privacy";
    default:
      return "";
  }
}

function csvCell(value) {
  let text = String(value ?? "").replace(/[\r\n]+/g, " ");
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function buildActivityCsv(items) {
  const lines = [["Activity Type", "Title", "Date", "Time", "Status", "Details"].map(csvCell).join(",")];
  for (const item of items) {
    const { date, time } = localDateTime(item.occurred_at);
    lines.push([
      ACTIVITY_LABELS[item.activity_type] || "Activity",
      item.description || "Activity",
      date,
      time,
      item.status || "Unavailable",
      activityDetails(item),
    ].map(csvCell).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function buildActivityReportHtml(items, { generatedAt = new Date(), logoDataUri = "", filters = {} } = {}) {
  const counts = Object.fromEntries(Object.keys(ACTIVITY_LABELS).map((key) => [key, 0]));
  for (const item of items) counts[item.activity_type] = (counts[item.activity_type] || 0) + 1;
  const groups = new Map();
  for (const item of items) {
    const { date, time } = localDateTime(item.occurred_at);
    const heading = date || "Date unavailable";
    if (!groups.has(heading)) groups.set(heading, []);
    groups.get(heading).push({ item, time });
  }
  const summary = Object.entries(counts).map(([key, count]) => `<div class="stat"><strong>${count}</strong><span>${escapeHtml(ACTIVITY_LABELS[key])}</span></div>`).join("");
  const records = groups.size ? [...groups.entries()].map(([date, entries]) => `<section class="day"><h2>${escapeHtml(date)}</h2>${entries.map(({ item, time }) => `<article><div class="record-head"><span class="type">${escapeHtml(ACTIVITY_LABELS[item.activity_type] || "Activity")}</span><time>${escapeHtml(time)}</time></div><h3>${escapeHtml(item.description || "Activity")}</h3><p class="status">Status: ${escapeHtml(item.status || "Unavailable")}</p>${activityDetails(item) ? `<p class="details">${escapeHtml(activityDetails(item))}</p>` : ""}</article>`).join("")}</section>`).join("") : `<div class="empty">No activity matched the selected filters and date range.</div>`;
  const filterLabel = filters.type && filters.type !== "all" ? (ACTIVITY_LABELS[filters.type] || filters.type) : "All activity types";
  const dateLabel = [filters.dateFrom, filters.dateTo].filter(Boolean).join(" to ") || "Any date";
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page{size:A4;margin:38px}*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#21143a;margin:0;font-size:11px}.brand{display:flex;align-items:center;gap:16px;border-bottom:3px solid #7417c9;padding-bottom:14px}.logo{width:76px;height:76px;object-fit:contain}.brand-title{color:#7417c9;font-size:23px;font-weight:700;margin:0}.brand-sub{color:#625a70;font-size:11px;margin-top:5px}.generated{margin:15px 0 5px;color:#514960}.filters{color:#514960;margin-bottom:17px}.summary{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 22px}.stat{min-width:92px;padding:10px 12px;border:1px solid #eadcf8;border-radius:9px;background:#fbf8ff}.stat strong{display:block;color:#7417c9;font-size:19px}.stat span{display:block;margin-top:3px;color:#514960;font-size:9px}.day{margin:18px 0}.day h2{color:#7417c9;font-size:15px;border-bottom:1px solid #eadcf8;padding-bottom:6px}article{border:1px solid #e9e4ef;border-radius:8px;padding:11px 13px;margin:9px 0;page-break-inside:avoid}.record-head{display:flex;justify-content:space-between;color:#6e637e}.type{text-transform:uppercase;letter-spacing:.7px;color:#7417c9;font-weight:bold;font-size:9px}h3{font-size:12px;margin:7px 0;color:#21143a}.status,.details{margin:5px 0 0;line-height:1.45;color:#514960}.empty{padding:28px;text-align:center;border:1px dashed #cdb9e4;border-radius:8px;color:#514960}.footer{margin-top:26px;padding-top:8px;border-top:1px solid #e9e4ef;color:#81798b;font-size:9px}
  </style></head><body><header class="brand">${logoDataUri ? `<img class="logo" src="${logoDataUri}" />` : ""}<div><h1 class="brand-title">SafeSteps</h1><div class="brand-sub">My Activity History Report</div></div></header><p class="generated">Generated: ${escapeHtml(generatedAt.toLocaleString())}</p><p class="filters">Filters: ${escapeHtml(filterLabel)} · ${escapeHtml(dateLabel)}</p><div class="summary">${summary}</div>${records}<div class="footer">SafeSteps · Personal activity report · Keep this document private</div></body></html>`;
}

function reportFilename(extension, date = new Date()) {
  const dateStamp = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const timeStamp = `${String(date.getHours()).padStart(2, "0")}${String(date.getMinutes()).padStart(2, "0")}${String(date.getSeconds()).padStart(2, "0")}`;
  return `safesteps-activity-history-${dateStamp}-${timeStamp}.${extension}`;
}

async function fetchAllActivityHistory(fetchPage, filters = {}) {
  const items = [];
  let offset = 0;
  let total = Infinity;
  while (offset < total) {
    const page = await fetchPage({ ...filters, limit: 100, offset });
    if (!Array.isArray(page?.items)) throw new Error("Activity history returned an invalid export page.");
    items.push(...page.items);
    total = Number.isInteger(page.total) ? page.total : items.length;
    if (page.items.length === 0) break;
    offset += page.items.length;
  }
  return items;
}

module.exports = { ACTIVITY_LABELS, activityDetails, buildActivityCsv, buildActivityReportHtml, fetchAllActivityHistory, reportFilename };
