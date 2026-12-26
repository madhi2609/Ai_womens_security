import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Linking, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { Asset } from "expo-asset";
import * as FileSystem from "expo-file-system/legacy";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { useFocusEffect } from "@react-navigation/native";
import { getActivityHistory, getActivitySummary, getAllActivityHistory } from "../services/safety";
import { activityDateRangeToIso, formatActivityDate, isBeforeStartDate, parseLocalDate, toDateKey } from "../utils/activityDates";
import activityReport from "../utils/activityReport";

const FILTERS = [["all", "All"], ["sos", "SOS"], ["notification", "Notifications"], ["app_usage", "App usage"], ["incident", "Reports"], ["emergency_contact", "Contacts"], ["chatbot", "Chatbot"]];
const LABELS = { sos: "SOS", notification: "Notification", app_usage: "App usage", incident: "Incident report", emergency_contact: "Emergency contact", chatbot: "Chatbot" };
const COLORS = { sos: "#C82449", notification: "#1672B7", app_usage: "#7417C9", incident: "#E36D28", emergency_contact: "#218259", chatbot: "#7032B6" };

function CalendarIcon() {
  return <View style={styles.calendarIcon} accessibilityElementsHidden>
    <View style={styles.calendarTop}><View style={styles.calendarRing} /><View style={styles.calendarRing} /></View>
    <View style={styles.calendarMarks}><View style={styles.calendarMark} /><View style={styles.calendarMark} /><View style={styles.calendarMark} /><View style={styles.calendarMark} /></View>
  </View>;
}

export default function ActivityHistoryScreen({ navigation }) {
  const [filter, setFilter] = useState("all"); const [items, setItems] = useState([]); const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true); const [refreshing, setRefreshing] = useState(false); const [error, setError] = useState(""); const [offset, setOffset] = useState(0); const [total, setTotal] = useState(0); const [dateFrom, setDateFrom] = useState(""); const [dateTo, setDateTo] = useState("");
  const [datePicker, setDatePicker] = useState(null); const [calendarMonth, setCalendarMonth] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1); });
  const [exporting, setExporting] = useState(null);
  const load = useCallback(async (reset = true) => {
    const pageOffset = reset ? 0 : offset; setError(""); if (reset) setLoading(true);
    if (dateFrom && dateTo && dateTo < dateFrom) { setError("End Date must be on or after Start Date."); setLoading(false); return; }
    try { const range = activityDateRangeToIso(dateFrom, dateTo); const [page, counts] = await Promise.all([getActivityHistory({ type: filter === "all" ? undefined : filter, ...range, limit: 50, offset: pageOffset }), getActivitySummary()]); setItems((current) => reset ? page.items : [...current, ...page.items]); setOffset(pageOffset + page.items.length); setTotal(page.total); setSummary(counts.counts); }
    catch (e) { setError(e.message || "Could not load activity history."); } finally { setLoading(false); setRefreshing(false); }
  }, [filter, offset, dateFrom, dateTo]);
  useFocusEffect(useCallback(() => { load(true); }, [filter]));
  const refresh = () => { setRefreshing(true); load(true); };
  const openDatePicker = (field) => { const selected = parseLocalDate(field === "start" ? dateFrom : dateTo) || new Date(); setCalendarMonth(new Date(selected.getFullYear(), selected.getMonth(), 1)); setDatePicker(field); };
  const selectDate = (date) => { const value = toDateKey(date); if (datePicker === "start") { setDateFrom(value); if (dateTo && dateTo < value) setDateTo(""); } else { if (isBeforeStartDate(date, dateFrom)) return; setDateTo(value); } setDatePicker(null); };
  const firstWeekday = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1).getDay();
  const daysInMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate();
  const calendarCells = Array.from({ length: 42 }, (_, index) => { const day = index - firstWeekday + 1; return day > 0 && day <= daysInMonth ? new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), day) : null; });
  const getFilteredExportItems = async () => {
    if (dateFrom && dateTo && dateTo < dateFrom) throw new Error("End Date must be on or after Start Date.");
    const range = activityDateRangeToIso(dateFrom, dateTo);
    return getAllActivityHistory({ type: filter === "all" ? undefined : filter, ...range });
  };
  const downloadCsv = async () => {
    setExporting("csv");
    try {
      const records = await getFilteredExportItems();
      const csv = activityReport.buildActivityCsv(records);
      const filename = activityReport.reportFilename("csv");
      if (Platform.OS === "android") {
        const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
        if (!permission.granted) { Alert.alert("Download cancelled", "Choose a folder to save the CSV activity report."); return; }
        const fileUri = await FileSystem.StorageAccessFramework.createFileAsync(permission.directoryUri, filename, "text/csv");
        await FileSystem.writeAsStringAsync(fileUri, csv, { encoding: FileSystem.EncodingType.UTF8 });
      } else {
        const fileUri = `${FileSystem.cacheDirectory}${filename}`;
        await FileSystem.writeAsStringAsync(fileUri, csv, { encoding: FileSystem.EncodingType.UTF8 });
        if (!(await Sharing.isAvailableAsync())) throw new Error("File sharing is unavailable on this device.");
        await Sharing.shareAsync(fileUri, { mimeType: "text/csv", dialogTitle: "Save activity history CSV", UTI: "public.comma-separated-values-text" });
      }
      Alert.alert(records.length ? "Download ready" : "Empty report saved", records.length ? `${filename} was saved successfully.` : `No matching activity was found. An empty CSV report was saved as ${filename}.`);
    } catch (e) { Alert.alert("Download failed", e.message || "Could not create the CSV activity report."); }
    finally { setExporting(null); }
  };
  const exportPdf = async () => {
    setExporting("pdf");
    try {
      const records = await getFilteredExportItems();
      const generatedAt = new Date();
      const logoAsset = Asset.fromModule(require("../assets/images/womens-security-logo.png.jpeg"));
      await logoAsset.downloadAsync();
      const logoBase64 = await FileSystem.readAsStringAsync(logoAsset.localUri, { encoding: FileSystem.EncodingType.Base64 });
      const html = activityReport.buildActivityReportHtml(records, { generatedAt, logoDataUri: `data:image/jpeg;base64,${logoBase64}`, filters: { type: filter, dateFrom: dateFrom ? formatActivityDate(dateFrom) : "", dateTo: dateTo ? formatActivityDate(dateTo) : "" } });
      const pdf = await Print.printToFileAsync({ html, width: 595, height: 842, margins: { top: 36, right: 38, bottom: 36, left: 38 } });
      const filename = activityReport.reportFilename("pdf", generatedAt);
      const namedPdfUri = `${FileSystem.cacheDirectory}${filename}`;
      await FileSystem.copyAsync({ from: pdf.uri, to: namedPdfUri });
      if (!(await Sharing.isAvailableAsync())) throw new Error("The Android share sheet is unavailable on this device.");
      await Sharing.shareAsync(namedPdfUri, { mimeType: "application/pdf", dialogTitle: "Share SafeSteps activity report", UTI: "com.adobe.pdf" });
      Alert.alert(records.length ? "PDF ready" : "Empty report ready", records.length ? `${filename} is ready to share or save.` : `No matching activity was found. ${filename} contains an empty activity report.`);
    } catch (e) { Alert.alert("PDF export failed", e.message || "Could not generate the PDF activity report."); }
    finally { setExporting(null); }
  };
  return <SafeAreaView edges={["top", "bottom"]} style={styles.safe}><StatusBar style="dark" />
    <View style={styles.header}><Pressable onPress={() => navigation.goBack()} accessibilityRole="button" style={styles.back}><Text style={styles.backText}>‹</Text></Pressable><View><Text style={styles.title}>My Activity History</Text><Text style={styles.subtitle}>Your account activity in one place</Text></View></View>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      <Text style={styles.section}>ACTIVITY SUMMARY</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cards}>{FILTERS.slice(1).map(([key, label]) => <Pressable key={key} onPress={() => setFilter(key)} style={[styles.card, filter === key && styles.selectedCard]}><Text style={[styles.count, { color: COLORS[key] }]}>{summary?.[key] ?? "—"}</Text><Text style={styles.cardLabel}>{label}</Text></Pressable>)}</ScrollView>
      <Text style={styles.section}>FILTER BY ACTIVITY</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>{FILTERS.map(([key, label]) => <Pressable key={key} onPress={() => { setFilter(key); setOffset(0); }} style={[styles.chip, filter === key && styles.activeChip]}><Text style={[styles.chipText, filter === key && styles.activeChipText]}>{label}</Text></Pressable>)}</ScrollView>
      <View style={styles.dates}>
        <Pressable accessibilityRole="button" accessibilityLabel={dateFrom ? `Start Date ${formatActivityDate(dateFrom)}` : "Choose Start Date"} onPress={() => openDatePicker("start")} style={styles.dateField}><Text numberOfLines={1} style={[styles.dateFieldText, !dateFrom && styles.datePlaceholder]}>{dateFrom ? formatActivityDate(dateFrom) : "Start Date"}</Text><CalendarIcon /></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={dateTo ? `End Date ${formatActivityDate(dateTo)}` : "Choose End Date"} onPress={() => openDatePicker("end")} style={styles.dateField}><Text numberOfLines={1} style={[styles.dateFieldText, !dateTo && styles.datePlaceholder]}>{dateTo ? formatActivityDate(dateTo) : "End Date"}</Text><CalendarIcon /></Pressable>
        <Pressable accessibilityRole="button" onPress={() => load(true)} style={styles.apply}><Text style={styles.applyText}>Apply</Text></Pressable>
      </View>
      <View style={styles.exportActions}>
        <Pressable accessibilityRole="button" disabled={Boolean(exporting)} onPress={downloadCsv} style={[styles.exportButton, styles.exportSecondary, exporting && styles.exportDisabled]}>{exporting === "csv" ? <ActivityIndicator color="#7417C9" /> : <Text style={styles.exportSecondaryText}>Download CSV</Text>}</Pressable>
        <Pressable accessibilityRole="button" disabled={Boolean(exporting)} onPress={exportPdf} style={[styles.exportButton, styles.exportPrimary, exporting && styles.exportDisabled]}>{exporting === "pdf" ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.exportPrimaryText}>Export to PDF</Text>}</Pressable>
      </View>
      {loading ? <View style={styles.center}><ActivityIndicator color="#7417C9" /><Text style={styles.muted}>Loading your history…</Text></View> : error ? <View style={styles.state}><Text style={styles.error}>{error}</Text><Pressable onPress={() => load(true)} style={styles.retry}><Text style={styles.retryText}>Try again</Text></Pressable></View> : items.length === 0 ? <View style={styles.state}><Text style={styles.emptyTitle}>No activity yet</Text><Text style={styles.muted}>Activity recorded for your account will appear here.</Text></View> : <View style={styles.list}>{items.map((item) => <View key={item.id} style={styles.row}><View style={[styles.dot, { backgroundColor: COLORS[item.activity_type] || "#7417C9" }]} /><View style={styles.rowBody}><Text style={styles.kind}>{LABELS[item.activity_type] || "Activity"}</Text><Text style={styles.description}>{item.description}</Text><Text style={styles.date}>{item.occurred_at ? new Date(item.occurred_at).toLocaleString() : "Time unavailable"}</Text>{item.activity_type === "notification" ? <Text style={styles.detail}>{item.metadata?.message_available ? item.metadata.message : `Message content was not retained · status: ${item.status || "unavailable"}`}</Text> : null}{item.activity_type === "sos" ? <><Text style={styles.detail}>Alert status: {item.status || "recorded"} · Resolution status is not tracked</Text><Text style={styles.detail}>Location {item.metadata?.location_available ? "recorded" : "unavailable"} · SMS delivered to {item.metadata?.sms_delivered_count || 0} of {item.metadata?.sms_count || 0} contacts · {item.metadata?.activation_method || "method unavailable"}</Text>{item.metadata?.location_url ? <Pressable onPress={() => Linking.openURL(item.metadata.location_url)}><Text style={styles.link}>Open SOS location map</Text></Pressable> : null}</> : null}{item.activity_type === "incident" ? <Text style={styles.detail}>Status: {item.status || "recorded"} · Evidence {item.metadata?.evidence_available ? "attached" : "not attached"}</Text> : null}{item.activity_type === "app_usage" && item.metadata?.foreground_seconds != null ? <Text style={styles.detail}>Foreground time: {Math.floor(item.metadata.foreground_seconds / 60)} min · {item.status}{item.metadata?.ended_at ? ` · Ended ${new Date(item.metadata.ended_at).toLocaleString()}` : " · End time unavailable"}</Text> : null}{item.activity_type === "emergency_contact" ? <Text style={styles.detail}>Contact details are hidden</Text> : null}</View></View>)}</View>}
      {!loading && !error && offset < total ? <Pressable style={styles.more} onPress={() => load(false)}><Text style={styles.moreText}>Load more</Text></Pressable> : null}
    </ScrollView>
    <Modal transparent visible={datePicker !== null} animationType="fade" onRequestClose={() => setDatePicker(null)}>
      <View style={styles.modalBackdrop}><Pressable style={StyleSheet.absoluteFill} onPress={() => setDatePicker(null)} accessibilityRole="button" accessibilityLabel="Close calendar" /><View style={styles.calendarCard}>
        <Text style={styles.calendarTitle}>{datePicker === "start" ? "Select Start Date" : "Select End Date"}</Text>
        <View style={styles.monthHeader}><Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))} style={styles.monthArrow}><Text style={styles.monthArrowText}>‹</Text></Pressable><Text style={styles.monthTitle}>{calendarMonth.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</Text><Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))} style={styles.monthArrow}><Text style={styles.monthArrowText}>›</Text></Pressable></View>
        <View style={styles.calendarGrid}>{["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day, index) => <Text key={`${day}-${index}`} style={styles.weekday}>{day}</Text>)}</View>
        <View style={styles.calendarGrid}>{calendarCells.map((date, index) => { const selected = date && toDateKey(date) === (datePicker === "start" ? dateFrom : dateTo); const disabled = datePicker === "end" && date && isBeforeStartDate(date, dateFrom); return date ? <Pressable key={index} disabled={disabled} onPress={() => selectDate(date)} style={[styles.dayCell, selected && styles.selectedDay, disabled && styles.disabledDay]}><Text style={[styles.dayText, selected && styles.selectedDayText, disabled && styles.disabledDayText]}>{date.getDate()}</Text></Pressable> : <View key={index} style={styles.dayCell} />; })}</View>
        <View style={styles.calendarActions}>{(datePicker === "start" ? dateFrom : dateTo) ? <Pressable onPress={() => { if (datePicker === "start") setDateFrom(""); else setDateTo(""); setDatePicker(null); }} style={styles.clearDate}><Text style={styles.clearDateText}>Clear date</Text></Pressable> : <View /> }<Pressable onPress={() => setDatePicker(null)} style={styles.doneDate}><Text style={styles.doneDateText}>Done</Text></Pressable></View>
      </View></View>
    </Modal>
  </SafeAreaView>;
}

const styles = StyleSheet.create({ safe: { flex: 1, backgroundColor: "#F8F6FF" }, header: { minHeight: 72, flexDirection: "row", alignItems: "center", backgroundColor: "white", paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#EAE4F0" }, back: { width: 42, height: 48, justifyContent: "center" }, backText: { fontSize: 38, color: "#101B3A", lineHeight: 42 }, title: { fontSize: 18, fontWeight: "800", color: "#101B3A" }, subtitle: { fontSize: 12, color: "#687386", marginTop: 3 }, content: { padding: 18, paddingBottom: 36 }, section: { fontSize: 11, letterSpacing: 1.2, fontWeight: "900", color: "#687386", marginTop: 8, marginBottom: 12 }, cards: { gap: 10, paddingBottom: 10 }, card: { backgroundColor: "white", borderRadius: 14, minWidth: 105, padding: 14, borderWidth: 1, borderColor: "#EFEAF4" }, selectedCard: { borderColor: "#7417C9" }, count: { fontSize: 23, fontWeight: "900" }, cardLabel: { fontSize: 11, fontWeight: "700", color: "#465064", marginTop: 5 }, filters: { gap: 8, paddingBottom: 14 }, dates: { flexDirection: "row", gap: 7, alignItems: "center", marginBottom: 15, width: "100%" }, dateField: { flex: 1, minWidth: 0, height: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 5, backgroundColor: "white", borderRadius: 11, borderWidth: 1, borderColor: "#DCCBEA", paddingHorizontal: 10 }, dateFieldText: { flexShrink: 1, color: "#101B3A", fontSize: 13, fontWeight: "700" }, datePlaceholder: { color: "#687386", fontWeight: "600" }, calendarIcon: { width: 19, height: 19, borderWidth: 1.5, borderColor: "#7417C9", borderRadius: 4, paddingTop: 5, flexShrink: 0 }, calendarTop: { position: "absolute", left: -1, right: -1, top: 1, height: 5, flexDirection: "row", justifyContent: "space-around", borderBottomWidth: 1, borderColor: "#7417C9" }, calendarRing: { width: 2, height: 5, marginTop: -3, borderRadius: 1, backgroundColor: "#7417C9" }, calendarMarks: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignContent: "center", gap: 2, paddingHorizontal: 3 }, calendarMark: { width: 3, height: 3, borderRadius: 1, backgroundColor: "#7417C9" }, apply: { backgroundColor: "#7417C9", minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 11 }, applyText: { color: "white", fontWeight: "800", fontSize: 12 }, exportActions: { flexDirection: "row", gap: 10, marginBottom: 18 }, exportButton: { flex: 1, minHeight: 46, borderRadius: 13, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 }, exportPrimary: { backgroundColor: "#7417C9" }, exportSecondary: { backgroundColor: "white", borderWidth: 1, borderColor: "#7417C9" }, exportPrimaryText: { color: "white", fontSize: 13, fontWeight: "800" }, exportSecondaryText: { color: "#7417C9", fontSize: 13, fontWeight: "800" }, exportDisabled: { opacity: 0.65 }, chip: { backgroundColor: "white", borderColor: "#E7E0ED", borderWidth: 1, borderRadius: 18, paddingVertical: 8, paddingHorizontal: 13 }, activeChip: { backgroundColor: "#7417C9", borderColor: "#7417C9" }, chipText: { color: "#465064", fontWeight: "700", fontSize: 12 }, activeChipText: { color: "white" }, list: { gap: 10 }, row: { flexDirection: "row", gap: 12, backgroundColor: "white", borderRadius: 16, padding: 15, borderColor: "#EFEAF4", borderWidth: 1 }, dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 }, rowBody: { flex: 1 }, kind: { fontSize: 10, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.8, color: "#7417C9" }, description: { color: "#101B3A", fontSize: 14, fontWeight: "700", marginTop: 4 }, date: { color: "#687386", fontSize: 12, marginTop: 5 }, detail: { color: "#465064", fontSize: 12, marginTop: 8 }, link: { color: "#1672B7", fontWeight: "800", fontSize: 12, marginTop: 8 }, center: { alignItems: "center", padding: 38, gap: 10 }, state: { backgroundColor: "white", alignItems: "center", padding: 28, borderRadius: 16 }, emptyTitle: { color: "#101B3A", fontWeight: "800", fontSize: 16, marginBottom: 6 }, muted: { color: "#687386", fontSize: 13, textAlign: "center" }, error: { color: "#B42338", textAlign: "center" }, retry: { backgroundColor: "#7417C9", paddingHorizontal: 18, paddingVertical: 10, borderRadius: 12, marginTop: 12 }, retryText: { color: "white", fontWeight: "800" }, more: { alignSelf: "center", marginTop: 16, padding: 13 }, moreText: { color: "#7417C9", fontWeight: "800" }, modalBackdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 22, backgroundColor: "rgba(16, 27, 58, 0.44)" }, calendarCard: { width: "100%", maxWidth: 380, backgroundColor: "white", borderRadius: 22, padding: 20, elevation: 12 }, calendarTitle: { fontSize: 17, fontWeight: "900", color: "#101B3A", marginBottom: 12 }, monthHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }, monthArrow: { width: 38, height: 38, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: "#F5ECFC" }, monthArrowText: { color: "#7417C9", fontSize: 28, lineHeight: 32 }, monthTitle: { color: "#101B3A", fontWeight: "800", fontSize: 15 }, calendarGrid: { flexDirection: "row", flexWrap: "wrap" }, weekday: { width: "14.2857%", height: 34, textAlign: "center", textAlignVertical: "center", color: "#687386", fontWeight: "800", fontSize: 12 }, dayCell: { width: "14.2857%", height: 42, alignItems: "center", justifyContent: "center", borderRadius: 12 }, dayText: { color: "#26334A", fontSize: 14, fontWeight: "600" }, selectedDay: { backgroundColor: "#7417C9" }, selectedDayText: { color: "white", fontWeight: "900" }, disabledDay: { opacity: 0.35 }, disabledDayText: { color: "#98A2B3" }, calendarActions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 14 }, clearDate: { paddingVertical: 10, paddingHorizontal: 4 }, clearDateText: { color: "#7417C9", fontWeight: "800" }, doneDate: { backgroundColor: "#7417C9", paddingVertical: 10, paddingHorizontal: 20, borderRadius: 12 }, doneDateText: { color: "white", fontWeight: "800" } });
