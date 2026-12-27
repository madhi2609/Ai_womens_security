import { API_BASE_URL, apiRequest, apiXhrRequest } from "./api";
import { File, Paths } from "expo-file-system";
import activityReport from "../utils/activityReport";
import {
  clearOfficerToken,
  getOfficerToken,
  getStoredToken,
  saveOfficerToken,
} from "./auth";

async function authenticatedRequest(path, options = {}) {
  const token = await getStoredToken();
  if (!token) {
    throw new Error("Your session has expired. Please sign in again.");
  }
  return apiRequest(path, { ...options, token });
}

export function submitSOSAlert(alert) {
  return authenticatedRequest("/sos/alerts", {
    method: "POST",
    body: alert,
    timeoutMs: 60000,
  });
}

export function resolveSOSAlert(alertId) {
  return authenticatedRequest(`/sos/alerts/${alertId}/resolve`, { method: "POST" });
}

export function getSOSAlertSmsStatus(alertId) {
  return authenticatedRequest(`/sos/alerts/${alertId}/sms`);
}

export function retrySOSAlertSms(alertId) {
  return authenticatedRequest(`/sos/alerts/${alertId}/sms/retry`, {
    method: "POST",
  });
}

export function submitIncidentReport(report) {
  return authenticatedRequest("/incidents", { method: "POST", body: report });
}

export async function uploadIncidentEvidence(incidentId, attachment, onUploadProgress) {
  const endpointPath = `/incidents/${incidentId}/evidence`;
  const token = await getStoredToken();
  if (!token) throw new Error("Your session has expired. Sign in again to upload incident evidence.");
  if (!API_BASE_URL) throw new Error("The SafeSteps backend URL is not configured.");
  const file = new File(attachment.uri);
  if (!file.exists || file.size <= 0) throw new Error("The selected evidence file is missing or empty.");
  if (file.size > 50 * 1024 * 1024) throw new Error("Evidence files must be smaller than 50 MB.");
  const formData = new FormData();
  formData.append("file", {
    uri: attachment.uri,
    name: attachment.name,
    type: attachment.mimeType,
  });
  formData.append("captured_at", attachment.capturedAt);
  console.info(`[Incident evidence] stage=uploading endpoint=${endpointPath} type=${attachment.mimeType} size_bytes=${file.size}`);
  try {
    const response = await apiXhrRequest(`${API_BASE_URL}${endpointPath}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      body: formData,
      onUploadProgress: (percent) => {
        console.info(`[Incident evidence] stage=progress endpoint=${endpointPath} percent=${percent}`);
        onUploadProgress?.(percent);
      },
      timeout: 120000,
    });
    const data = await response.json();
    console.info(`[Incident evidence] stage=response endpoint=${endpointPath} http_status=${response.status}`);
    if (!response.ok || data?.status !== "stored" || data?.incident_id !== incidentId) {
      const detail = Array.isArray(data?.detail) ? data.detail.map((item) => item.msg).join(" ") : data?.detail;
      console.error(`[Incident evidence] stage=failed endpoint=${endpointPath} http_status=${response.status}`);
      throw new Error(typeof detail === "string" ? detail : "The server did not confirm evidence storage.");
    }
    console.info(`[Incident evidence] stage=stored incident_id=${incidentId} evidence_id=${data.id}`);
    return data;
  } catch (error) {
    console.error(`[Incident evidence] stage=upload_error endpoint=${endpointPath} exception_type=${error?.name || "Error"}`);
    throw error;
  }
}

export function getEmergencyContacts() {
  return authenticatedRequest("/emergency-contacts");
}

export function addEmergencyContact(contact) {
  return authenticatedRequest("/emergency-contacts", {
    method: "POST",
    body: contact,
  });
}

export function updateEmergencyContact(contactId, contact) {
  return authenticatedRequest(`/emergency-contacts/${contactId}`, {
    method: "PUT",
    body: contact,
  });
}

export function removeEmergencyContact(contactId) {
  return authenticatedRequest(`/emergency-contacts/${contactId}`, {
    method: "DELETE",
  });
}

export async function getActivityHistory(filters = {}) {
  const query = new URLSearchParams();
  if (filters.type) query.set("activity_type", filters.type);
  if (filters.dateFrom) query.set("date_from", filters.dateFrom);
  if (filters.dateTo) query.set("date_to", filters.dateTo);
  query.set("limit", String(filters.limit || 50));
  query.set("offset", String(filters.offset || 0));
  return authenticatedRequest(`/api/activity-history?${query.toString()}`);
}

export function getAllActivityHistory(filters = {}) {
  return activityReport.fetchAllActivityHistory(getActivityHistory, filters);
}

export function getActivitySummary() {
  return authenticatedRequest("/api/activity-history/summary");
}

let activeUsageSessionId = null;

export async function updateUsageSession(payload) {
  const result = await authenticatedRequest("/api/activity-history/usage", { method: "POST", body: payload });
  activeUsageSessionId = payload.action === "foreground" ? result.session_id : null;
  return result;
}

export function getActiveUsageSessionId() {
  return activeUsageSessionId;
}

export async function closeActiveUsageSession() {
  if (!activeUsageSessionId) return;
  return updateUsageSession({ session_id: activeUsageSessionId, foreground_seconds: 300, action: "logout" });
}

export function getOfficerPortalAccess() {
  return authenticatedRequest("/officer/portal");
}

export async function signInOfficer(credentials) {
  const result = await apiRequest("/officer/login", {
    method: "POST",
    body: credentials,
  });
  await saveOfficerToken(result.access_token);
  return result.user;
}

async function officerRequest(path, options = {}) {
  const token = await getOfficerToken();
  if (!token) {
    throw new Error("Your officer session has expired. Please sign in again.");
  }
  return apiRequest(path, { ...options, token });
}

export function getOfficerEvidence(filters = {}) {
  const query = new URLSearchParams();
  if (filters.evidenceId) query.set("evidence_id", filters.evidenceId);
  if (filters.status) query.set("status", filters.status);
  if (filters.dateFrom) query.set("date_from", filters.dateFrom);
  if (filters.dateTo) query.set("date_to", filters.dateTo);
  const suffix = query.toString();
  return officerRequest(`/officer/evidence${suffix ? `?${suffix}` : ""}`);
}

export function getOfficerIncidents() {
  return officerRequest('/officer/incidents');
}

export function deleteIncidentEvidence(evidenceId) {
  return officerRequest(`/officer/incidents/evidence/${evidenceId}`, { method: 'DELETE' });
}

export function deleteOfficerEvidence(evidenceId) {
  return officerRequest(`/officer/evidence/${evidenceId}`, {
    method: "DELETE",
  });
}

export function checkOfficerPortalAccess() {
  return officerRequest("/officer/portal");
}

export function signOutOfficer() {
  return clearOfficerToken();
}

export function getOfficerEvidenceContentUrl(evidenceId) {
  if (!API_BASE_URL) {
    throw new Error("The SafeSteps backend URL is not configured.");
  }
  return `${API_BASE_URL}/officer/evidence/${evidenceId}/content`;
}

export function getIncidentEvidence() {
  return officerRequest('/officer/incidents/evidence');
}

export function getIncidentEvidenceContentUrl(evidenceId) {
  return `${API_BASE_URL}/officer/incidents/evidence/${evidenceId}/content`;
}

export async function downloadOfficerEvidence(evidenceId) {
  const token = await getOfficerToken();
  if (!token) {
    throw new Error("Your officer session has expired. Please sign in again.");
  }
  const destination = new File(
    Paths.cache,
    `safesteps-evidence-${evidenceId}-${Date.now()}.mp4`
  );
  const file = await File.downloadFileAsync(
    `${getOfficerEvidenceContentUrl(evidenceId)}?download=true`,
    destination,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  return file.uri;
}

export async function uploadSOSEvidence(alertId, fileUri, onUploadProgress) {
  const endpointPath = `/officer/sos/${alertId}/evidence`;
  const token = await getStoredToken();
  if (!token) {
    throw new Error("Your session has expired. Sign in again to upload SOS evidence.");
  }
  if (!API_BASE_URL) {
    throw new Error("The SafeSteps backend URL is not configured.");
  }
  if (!Number.isInteger(alertId) || alertId < 1) {
    throw new Error("The SOS event ID is invalid. Evidence cannot be uploaded.");
  }
  if (typeof fileUri !== "string" || !fileUri.startsWith("file://")) {
    throw new Error("The recorded evidence does not have a valid local file URI.");
  }

  const recording = new File(fileUri);
  if (!recording.exists || recording.size <= 0) {
    throw new Error(
      "The saved recording is no longer available on this device. Retry recording for this SOS event."
    );
  }
  if (recording.size > 50 * 1024 * 1024) {
    throw new Error("The evidence video exceeds the 50 MB upload limit.");
  }

  const formData = new FormData();
  formData.append("file", {
    uri: recording.uri,
    name: `sos-${alertId}-evidence.mp4`,
    type: "video/mp4",
  });
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 120000);
  console.info(
    `[SOS evidence] stage=uploading endpoint=${endpointPath} size_bytes=${recording.size}`
  );
  try {
    const response = await apiXhrRequest(
      `${API_BASE_URL}${endpointPath}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        body: formData,
        signal: controller.signal,
        onUploadProgress,
      }
    );
    console.info(
      `[SOS evidence] stage=response endpoint=${endpointPath} http_status=${response.status}`
    );
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = Array.isArray(data?.detail)
        ? data.detail.map((item) => item.msg).join(" ")
        : data?.detail;
      throw new Error(
        `${typeof detail === "string" ? detail : "Evidence upload failed."} (HTTP ${response.status})`
      );
    }
    if (data?.status !== "stored" || data.sos_alert_id !== alertId) {
      throw new Error("The server did not confirm storage for this SOS event.");
    }
    return data;
  } catch (error) {
    console.warn(
      `[SOS evidence] stage=failed endpoint=${endpointPath} exception_type=${error?.name || "Error"}`
    );
    if (error.name === "AbortError") {
      throw new Error("Evidence upload timed out. The SOS alert remains recorded.");
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}
