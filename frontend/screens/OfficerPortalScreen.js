import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { VideoView, useVideoPlayer } from "expo-video";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import * as Sharing from "expo-sharing";
import { useFocusEffect } from "@react-navigation/native";

import ModuleLayout, { moduleStyles } from "../components/ModuleLayout";
import PasswordInput from "../components/PasswordInput";
import {
  checkOfficerPortalAccess,
  deleteOfficerEvidence,
  downloadOfficerEvidence,
  getOfficerEvidence,
  getOfficerIncidents,
  getIncidentEvidenceContentUrl,
  deleteIncidentEvidence,
  getOfficerEvidenceContentUrl,
  signInOfficer,
  signOutOfficer,
} from "../services/safety";
import { getOfficerToken, getProfile } from "../services/auth";

function EvidencePlayer({ evidence, token, onClose }) {
  const [playbackError, setPlaybackError] = useState("");
  const player = useVideoPlayer(
    {
      uri: evidence.source === "incident" ? getIncidentEvidenceContentUrl(evidence.id) : getOfficerEvidenceContentUrl(evidence.id),
      headers: { Authorization: `Bearer ${token}` },
    },
    (videoPlayer) => {
      videoPlayer.play();
    }
  );
  useEffect(() => {
    const subscription = player.addListener("statusChange", (event) => {
      if (event.status === "error") {
        console.warn(
          `[Officer evidence] stage=playback_failed source=${evidence.source || "sos"} evidence_id=${evidence.id} exception_type=${event.error?.name || "PlaybackError"}`
        );
        setPlaybackError(
          event.error?.message || "Evidence playback failed. Check your officer session and connection."
        );
      } else if (event.status === "readyToPlay") {
        setPlaybackError("");
      }
    });
    return () => subscription.remove();
  }, [player]);

  return (
    <Modal animationType="slide" onRequestClose={onClose} statusBarTranslucent visible>
      <SafeAreaView style={styles.playerScreen}>
        <View style={styles.playerHeader}>
          <Text style={styles.playerTitle}>{evidence.source === "incident" ? `Incident Evidence #${evidence.id}` : `SOS Evidence #${evidence.id}`}</Text>
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.closeButton}>
            <Text style={styles.closeButtonText}>Close</Text>
          </Pressable>
        </View>
        <VideoView
          player={player}
          style={styles.video}
          contentFit="contain"
          nativeControls
          allowsFullscreen
        />
        {playbackError ? (
          <Text accessibilityRole="alert" style={styles.playbackError}>
            {playbackError}
          </Text>
        ) : null}
        <Text style={styles.playerNote}>
          Access is authenticated and recorded in the officer audit log.
        </Text>
      </SafeAreaView>
    </Modal>
  );
}

export default function OfficerPortalScreen({ navigation }) {
  const [isChecking, setIsChecking] = useState(true);
  const [officer, setOfficer] = useState(null);
  const [officerToken, setOfficerToken] = useState(null);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [evidence, setEvidence] = useState([]);
  const [incidentReports, setIncidentReports] = useState([]);
  const [storedCount, setStoredCount] = useState(0);
  const [deletedCount, setDeletedCount] = useState(0);
  const [evidenceIdFilter, setEvidenceIdFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("stored");
  const [loadingEvidence, setLoadingEvidence] = useState(false);
  const [evidenceError, setEvidenceError] = useState("");
  const [selectedEvidence, setSelectedEvidence] = useState(null);
  const [isDownloading, setIsDownloading] = useState(false);

  const loadEvidence = useCallback(
    async (filter = {}) => {
      setLoadingEvidence(true);
      setEvidenceError("");
      try {
        console.info("[Officer evidence] stage=list_requested endpoint=/officer/evidence");
        const [result, incidents] = await Promise.all([getOfficerEvidence(filter), getOfficerIncidents()]);
        setEvidence(result.items.map((item) => ({ ...item, source: "sos" })));
        setIncidentReports(incidents.items);
        setStoredCount(result.stored_count);
        setDeletedCount(result.deleted_count);
        console.info(
          `[Officer evidence] stage=list_loaded endpoint=/officer/evidence result_count=${result.items.length} incident_count=${incidents.items.length}`
        );
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Evidence records could not be loaded.";
        console.error(
          `[Officer evidence] stage=list_failed endpoint=/officer/evidence exception_type=${error?.name || "Error"}`
        );
        setEvidenceError(message);
        if (
          message.includes("valid access token") ||
          message.toLowerCase().includes("session has expired")
        ) {
          await signOutOfficer();
          setOfficer(null);
          setOfficerToken(null);
          setLoginError("Officer session expired. Sign in again to continue.");
        }
      } finally {
        setLoadingEvidence(false);
      }
    },
    []
  );

  useFocusEffect(
    useCallback(() => {
      if (officer) {
        void loadEvidence({ status: statusFilter });
      }
    }, [officer, loadEvidence, statusFilter])
  );

  useEffect(() => {
    let active = true;
    const restoreOfficer = async () => {
      try {
        const token = await getOfficerToken();
        if (!token) {
          if (active) setIsChecking(false);
          return;
        }
        const profile = await checkOfficerPortalAccess();
        if (!active) return;
        setOfficerToken(token);
        setOfficer(await getProfile(token));
        await loadEvidence();
      } catch (error) {
        if (!active) return;
        setLoginError(
          error?.message || "Officer session expired. Sign in again to continue."
        );
        try {
          await signOutOfficer();
        } catch (clearError) {
          setLoginError(
            `${error?.message || "Officer session expired."} The local officer session could not be cleared; sign out and try again.`
          );
        }
      } finally {
        if (active) setIsChecking(false);
      }
    };
    restoreOfficer();
    return () => {
      active = false;
    };
  }, [loadEvidence]);

  const handleOfficerLogin = async () => {
    if (isSigningIn) return;
    if (!identifier.trim() || !password) {
      setLoginError("Enter your officer login ID/email address and password.");
      return;
    }
    setIsSigningIn(true);
    setLoginError("");
    try {
      const profile = await signInOfficer({
        identifier: identifier.trim(),
        password,
      });
      const token = await getOfficerToken();
      const access = await checkOfficerPortalAccess();
      setOfficer(profile || access);
      setOfficerToken(token);
      setPassword("");
      await loadEvidence();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Officer sign-in failed.";
      setLoginError(
        message.includes("403") || message.toLowerCase().includes("access")
          ? `Access denied: ${message}`
          : message
      );
      try {
        await signOutOfficer();
      } catch (clearError) {
        setLoginError(
          `${message} The local officer session could not be cleared.`
        );
      }
    } finally {
      setIsSigningIn(false);
      setIsChecking(false);
    }
  };

  const handleSearch = () => {
    const filter = { status: statusFilter };
    if (evidenceIdFilter.trim()) {
      const id = Number(evidenceIdFilter.trim());
      if (!Number.isInteger(id) || id < 1) {
        setEvidenceError("Evidence ID must be a positive number.");
        return;
      }
      filter.evidenceId = String(id);
    }
    if (dateFilter.trim()) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateFilter.trim())) {
        setEvidenceError("Enter an event date in YYYY-MM-DD format.");
        return;
      }
      filter.dateFrom = `${dateFilter.trim()}T00:00:00Z`;
      filter.dateTo = `${dateFilter.trim()}T23:59:59Z`;
    }
    loadEvidence(filter);
  };

  const handleDownload = async (item) => {
    setIsDownloading(true);
    try {
      const uri = await downloadOfficerEvidence(item.id);
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error("Secure evidence download completed, but file sharing is unavailable on this device.");
      }
      await Sharing.shareAsync(uri, {
        dialogTitle: `Share SOS evidence #${item.id}`,
        mimeType: "video/mp4",
        UTI: "public.movie",
      });
    } catch (error) {
      Alert.alert(
        "Download failed",
        error?.message || "Evidence could not be downloaded."
      );
    } finally {
      setIsDownloading(false);
    }
  };

  const confirmDelete = (item) => {
    Alert.alert(
      "Delete SOS evidence?",
      `Permanently delete evidence #${item.id} for SOS event #${item.sos_alert_id}? This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete evidence",
          style: "destructive",
          onPress: async () => {
            try {
              const result = await deleteOfficerEvidence(item.id);
              if (result.status !== "deleted") {
                throw new Error("The server did not confirm evidence deletion.");
              }
              if (selectedEvidence?.id === item.id) setSelectedEvidence(null);
              await loadEvidence({ status: statusFilter });
              Alert.alert("Evidence deleted", `Evidence #${item.id} was deleted from private storage.`);
            } catch (error) {
              Alert.alert(
                "Deletion failed",
                error?.message || "The server could not confirm evidence deletion."
              );
            }
          },
        },
      ]
    );
  };

  const confirmDeleteIncidentEvidence = (item) => {
    Alert.alert(
      "Delete incident evidence?",
      `Permanently delete ${item.filename} from incident #${item.incident_id}? This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete evidence", style: "destructive", onPress: async () => {
          try {
            const result = await deleteIncidentEvidence(item.id);
            if (result.status !== "deleted") throw new Error("The server did not confirm evidence deletion.");
            setSelectedEvidence(null);
            await loadEvidence({ status: statusFilter });
            Alert.alert("Evidence deleted", `${item.filename} was deleted from private storage.`);
          } catch (error) {
            Alert.alert("Deletion failed", error?.message || "The server could not confirm evidence deletion.");
          }
        } },
      ]
    );
  };

  const handleOfficerSignOut = async () => {
    try {
      await signOutOfficer();
      setOfficer(null);
      setOfficerToken(null);
      setEvidence([]);
      setIncidentReports([]);
      setPassword("");
    } catch (error) {
      Alert.alert("Sign out failed", error?.message || "Officer session could not be cleared.");
    }
  };

  if (isChecking) {
    return (
      <ModuleLayout
        navigation={navigation}
        title="Indian Rescue Commander"
        subtitle="Verifying secure officer access"
      >
        <ActivityIndicator color="#EC167B" size="large" />
      </ModuleLayout>
    );
  }

  if (!officer) {
    return (
      <ModuleLayout
        navigation={navigation}
        title="Indian Rescue Commander"
        subtitle="Secure SOS evidence portal"
      >
        <View style={styles.loginCard}>
          <LinearGradient
            colors={["#FFF0F7", "#F3EAFF"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <Text style={moduleStyles.heading}>Indian Rescue Commander Sign In</Text>
          <Text style={moduleStyles.body}>
            Officer access is checked by the SafeSteps server. Ordinary accounts
            cannot view the evidence portal.
          </Text>
          <Text style={moduleStyles.label}>Officer login ID or email address</Text>
          <TextInput
            accessibilityLabel="Officer login ID or email address"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setIdentifier}
            placeholder="Enter your officer ID or email"
            placeholderTextColor="#9299A9"
            style={moduleStyles.input}
            value={identifier}
          />
          <Text style={moduleStyles.label}>Password</Text>
          <PasswordInput
              accessibilityLabel="Officer password"
              label="password"
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={setPassword}
              placeholder="Enter your password"
              placeholderTextColor="#9299A9"
              visible={showPassword}
              onToggleVisibility={() => setShowPassword((current) => !current)}
              containerStyle={styles.passwordRow}
              inputStyle={[moduleStyles.input, styles.passwordInput]}
              value={password}
            />
          {loginError ? (
            <Text accessibilityRole="alert" style={moduleStyles.error}>
              {loginError}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: isSigningIn, busy: isSigningIn }}
            disabled={isSigningIn}
            onPress={handleOfficerLogin}
            style={[moduleStyles.button, isSigningIn && moduleStyles.buttonDisabled]}
          >
            {isSigningIn ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={moduleStyles.buttonText}>Secure officer login</Text>
            )}
          </Pressable>
        </View>
      </ModuleLayout>
    );
  }

  return (
    <SafeAreaView edges={["top", "bottom"]} style={styles.portalSafeArea}>
      <StatusBar style="dark" />
      <View style={styles.portalHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to previous screen"
          onPress={() => navigation.goBack()}
          style={styles.portalBack}
        >
          <Text style={styles.portalBackText}>‹</Text>
        </Pressable>
        <View style={styles.portalHeaderCopy}>
          <Text style={styles.portalTitle}>Indian Rescue Commander</Text>
          <Text numberOfLines={1} style={styles.portalSubtitle}>
            {officer.name || "Authorized officer"}
          </Text>
        </View>
        <Pressable accessibilityRole="button" onPress={handleOfficerSignOut} style={styles.signOutButton}>
          <Text style={styles.signOutText}>Sign out</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.portalContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.countRow}>
          <View style={styles.countCard}>
            <Text style={styles.countNumber}>{storedCount}</Text>
            <Text style={styles.countLabel}>Stored evidence</Text>
          </View>
          <View style={styles.countCard}>
            <Text style={styles.countNumber}>{deletedCount}</Text>
            <Text style={styles.countLabel}>Deleted records</Text>
          </View>
        </View>

        <View style={styles.filterCard}>
          <Text style={moduleStyles.heading}>Search evidence</Text>
          <TextInput
            accessibilityLabel="Search by evidence ID"
            keyboardType="number-pad"
            onChangeText={setEvidenceIdFilter}
            placeholder="Evidence ID"
            placeholderTextColor="#9299A9"
            style={moduleStyles.input}
            value={evidenceIdFilter}
          />
          <TextInput
            accessibilityLabel="Filter by event date in YYYY-MM-DD format"
            onChangeText={setDateFilter}
            placeholder="Event date (YYYY-MM-DD)"
            placeholderTextColor="#9299A9"
            style={moduleStyles.input}
            value={dateFilter}
          />
          <View style={styles.filterRow}>
            {["stored", "deleted", "all"].map((filter) => (
              <Pressable
                key={filter}
                accessibilityRole="button"
                accessibilityState={{ selected: statusFilter === filter }}
                onPress={() => setStatusFilter(filter)}
                style={[
                  styles.filterChip,
                  statusFilter === filter && styles.filterChipSelected,
                ]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    statusFilter === filter && styles.filterChipTextSelected,
                  ]}
                >
                  {filter[0].toUpperCase() + filter.slice(1)}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.actionRow}>
            <Pressable accessibilityRole="button" onPress={handleSearch} style={[moduleStyles.button, styles.flexButton]}>
              <Text style={moduleStyles.buttonText}>Search</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => loadEvidence({ status: statusFilter })}
              style={[moduleStyles.secondaryButton, styles.flexButton]}
            >
              <Text style={moduleStyles.secondaryButtonText}>Refresh</Text>
            </Pressable>
          </View>
        </View>

        {evidenceError ? (
          <Text accessibilityRole="alert" style={moduleStyles.error}>
            {evidenceError}
          </Text>
        ) : null}

        <Text style={moduleStyles.heading}>Incident reports</Text>
        {loadingEvidence ? null : incidentReports.length === 0 ? (
          <Text style={moduleStyles.body}>No incident reports found.</Text>
        ) : incidentReports.map((report) => (
          <View key={`incident-${report.id}`} style={styles.evidenceRecord}>
            <View style={styles.recordHeading}>
              <Text style={styles.recordTitle}>Incident #{report.id} · {report.incident_type}</Text>
              <Text style={[styles.recordStatus, styles.recordStored]}>{report.status.toUpperCase()}</Text>
            </View>
            <Text style={moduleStyles.body}>Reported: {new Date(report.occurred_at).toLocaleString()}</Text>
            <Text style={moduleStyles.body}>{report.description}</Text>
            {report.evidence.length === 0 ? <Text style={moduleStyles.body}>No evidence attached</Text> : report.evidence.map((item) => (
              <View key={`incident-evidence-${item.id}`} style={styles.evidenceRecord}>
                <Text style={moduleStyles.heading}>{item.filename} · {item.status.toUpperCase()}</Text>
                <Text style={moduleStyles.body}>{item.media_type} · {(item.size_bytes / (1024 * 1024)).toFixed(1)} MB</Text>
                <Text style={moduleStyles.body}>Captured: {new Date(item.captured_at).toLocaleString()} · Uploaded: {new Date(item.uploaded_at).toLocaleString()}</Text>
                {item.status === "stored" && item.media_type.startsWith("image/") ? (
                  <Image source={{ uri: getIncidentEvidenceContentUrl(item.id), headers: { Authorization: `Bearer ${officerToken}` } }} style={{ width: "100%", height: 220, borderRadius: 12 }} resizeMode="contain" />
                ) : null}
                {item.status === "stored" || item.status === "deleting" ? <View style={styles.actionRow}>
                  {item.media_type.startsWith("video/") ? <Pressable accessibilityRole="button" onPress={() => setSelectedEvidence({ ...item, source: "incident" })} style={[moduleStyles.button, styles.flexButton]}><Text style={moduleStyles.buttonText}>Play</Text></Pressable> : null}
                  <Pressable accessibilityRole="button" onPress={() => confirmDeleteIncidentEvidence({ ...item, incident_id: report.id })} style={[styles.deleteButton, styles.flexButton]}><Text style={styles.deleteText}>{item.status === "deleting" ? "Retry deletion" : "Delete"}</Text></Pressable>
                </View> : null}
                {item.deleted_at ? <Text style={moduleStyles.body}>Deleted: {new Date(item.deleted_at).toLocaleString()}</Text> : null}
              </View>
            ))}
          </View>
        ))}

        <Text style={moduleStyles.heading}>SOS evidence records</Text>
        {loadingEvidence ? (
          <ActivityIndicator color="#EC167B" size="large" />
        ) : evidence.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={moduleStyles.heading}>No evidence found</Text>
            <Text style={moduleStyles.body}>
              Stored SOS evidence records will appear here.
            </Text>
          </View>
        ) : (
          evidence.map((item) => (
            <View key={item.id} style={styles.evidenceRecord}>
              <View style={styles.recordHeading}>
              <Text style={styles.recordTitle}>{item.source === "incident" ? `Incident #${item.incident_id} · ${item.filename}` : `SOS Evidence #${item.id}`}</Text>
                <Text
                  style={[
                    styles.recordStatus,
                    item.status === "stored"
                      ? styles.recordStored
                      : styles.recordDeleted,
                  ]}
                >
                  {item.status.toUpperCase()}
                </Text>
              </View>
              <Text style={moduleStyles.body}>{item.source === "incident" ? item.incident_type : `SOS event #${item.sos_alert_id}`}</Text>
              <Text style={moduleStyles.body}>
                Event: {new Date(item.occurred_at).toLocaleString()}
              </Text>
              <Text style={moduleStyles.body}>
                Uploaded: {new Date(item.uploaded_at).toLocaleString()}
              </Text>
              {item.source !== "incident" ? <Text style={moduleStyles.body}>
                Location: {item.latitude != null && item.longitude != null
                  ? `${item.latitude}, ${item.longitude}`
                  : "Unavailable when SOS was recorded"}
              </Text> : <Text style={moduleStyles.body}>{item.description}</Text>}
              <Text style={moduleStyles.body}>
                {item.uploader_user_id ? `Uploader account #${item.uploader_user_id} · ` : ""}{(item.size_bytes / (1024 * 1024)).toFixed(1)} MB{item.media_type ? ` · ${item.media_type}` : ""}
              </Text>
              {item.source === "incident" && item.media_type?.startsWith("image/") ? <Image source={{ uri: getIncidentEvidenceContentUrl(item.id), headers: { Authorization: `Bearer ${officerToken}` } }} style={{ width: "100%", height: 220, borderRadius: 12 }} resizeMode="contain" /> : null}
              {item.status === "stored" && (item.source === "sos" || item.media_type?.startsWith("video/")) ? (
                <View style={styles.actionRow}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setSelectedEvidence(item)}
                    style={[moduleStyles.button, styles.flexButton]}
                  >
                    <Text style={moduleStyles.buttonText}>{item.source === "incident" && item.media_type?.startsWith("image/") ? "View" : "Play"}</Text>
                  </Pressable>
                  {item.source === "sos" ? <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: isDownloading, busy: isDownloading }}
                    disabled={isDownloading}
                    onPress={() => handleDownload(item)}
                    style={[moduleStyles.secondaryButton, styles.flexButton]}
                  >
                    <Text style={moduleStyles.secondaryButtonText}>
                      {isDownloading ? "Downloading…" : "Download"}
                    </Text>
                  </Pressable> : null}
                  {item.source === "sos" ? <Pressable
                    accessibilityRole="button"
                    onPress={() => confirmDelete(item)}
                    style={[styles.deleteButton, styles.flexButton]}
                  >
                    <Text style={styles.deleteText}>Delete</Text>
                  </Pressable> : null}
                </View>
              ) : item.deleted_at ? (
                <Text style={moduleStyles.body}>
                  Deleted: {new Date(item.deleted_at).toLocaleString()}
                </Text>
              ) : null}
            </View>
          ))
        )}
      </ScrollView>

      {selectedEvidence && officerToken ? (
        <EvidencePlayer
          evidence={selectedEvidence}
          token={officerToken}
          onClose={() => setSelectedEvidence(null)}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  loginCard: {
    backgroundColor: "#FFFFFF",
    borderColor: "#F0E7F4",
    borderRadius: 22,
    borderWidth: 1,
    elevation: 4,
    gap: 13,
    overflow: "hidden",
    padding: 20,
    shadowColor: "#101B3A",
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
  },
  passwordRow: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderColor: "#DDE3EC",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    minHeight: 50,
    paddingLeft: 4,
  },
  passwordInput: {
    flex: 1,
    backgroundColor: "transparent",
    borderWidth: 0,
    minHeight: 48,
    paddingVertical: 10,
  },
  portalSafeArea: {
    backgroundColor: "#F8F6FF",
    flex: 1,
  },
  portalHeader: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderBottomColor: "#F0E7F4",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 10,
    minHeight: 70,
    paddingHorizontal: 12,
  },
  portalBack: {
    alignItems: "center",
    height: 44,
    justifyContent: "center",
    width: 42,
  },
  portalBackText: {
    color: "#101B3A",
    fontSize: 36,
    lineHeight: 40,
    marginTop: -4,
  },
  portalHeaderCopy: {
    flex: 1,
    gap: 2,
  },
  portalTitle: {
    color: "#101B3A",
    fontSize: 16,
    fontWeight: "900",
  },
  portalSubtitle: {
    color: "#687386",
    fontSize: 11,
  },
  signOutButton: {
    alignItems: "center",
    borderColor: "#E8D5F8",
    borderRadius: 11,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 42,
    paddingHorizontal: 11,
  },
  signOutText: {
    color: "#7417C9",
    fontSize: 12,
    fontWeight: "800",
  },
  portalContent: {
    alignSelf: "center",
    gap: 15,
    maxWidth: 620,
    padding: 16,
    paddingBottom: 36,
    width: "100%",
  },
  countRow: {
    flexDirection: "row",
    gap: 12,
  },
  countCard: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderColor: "#F0E7F4",
    borderRadius: 16,
    borderWidth: 1,
    flex: 1,
    padding: 14,
  },
  countNumber: {
    color: "#EC167B",
    fontSize: 26,
    fontWeight: "900",
  },
  countLabel: {
    color: "#687386",
    fontSize: 12,
    fontWeight: "700",
    marginTop: 3,
    textAlign: "center",
  },
  filterCard: {
    backgroundColor: "#FFFFFF",
    borderColor: "#F0E7F4",
    borderRadius: 18,
    borderWidth: 1,
    gap: 11,
    padding: 15,
  },
  filterRow: {
    flexDirection: "row",
    gap: 8,
  },
  filterChip: {
    alignItems: "center",
    borderColor: "#E8D5F8",
    borderRadius: 20,
    borderWidth: 1,
    flex: 1,
    justifyContent: "center",
    minHeight: 40,
    paddingHorizontal: 10,
  },
  filterChipSelected: {
    backgroundColor: "#FFF0F7",
    borderColor: "#EC167B",
  },
  filterChipText: {
    color: "#687386",
    fontSize: 12,
    fontWeight: "700",
  },
  filterChipTextSelected: {
    color: "#EC167B",
  },
  actionRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    marginTop: 8,
  },
  flexButton: {
    flex: 1,
    minHeight: 44,
  },
  emptyCard: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderColor: "#F0E7F4",
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
    padding: 20,
  },
  evidenceRecord: {
    backgroundColor: "#FFFFFF",
    borderColor: "#F0E7F4",
    borderRadius: 18,
    borderWidth: 1,
    elevation: 2,
    gap: 8,
    padding: 15,
    shadowColor: "#101B3A",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 7,
  },
  recordHeading: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  recordTitle: {
    color: "#101B3A",
    fontSize: 16,
    fontWeight: "900",
  },
  recordStatus: {
    borderRadius: 12,
    fontSize: 10,
    fontWeight: "900",
    overflow: "hidden",
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  recordStored: {
    backgroundColor: "#EAF6EE",
    color: "#24734A",
  },
  recordDeleted: {
    backgroundColor: "#FFF0F2",
    color: "#A63D40",
  },
  deleteButton: {
    alignItems: "center",
    backgroundColor: "#FFF0F2",
    borderColor: "#F2C5CA",
    borderRadius: 13,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 8,
  },
  deleteText: {
    color: "#A3202C",
    fontSize: 13,
    fontWeight: "800",
  },
  playerScreen: {
    backgroundColor: "#101B3A",
    flex: 1,
    padding: 16,
  },
  playerHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 18,
  },
  playerTitle: {
    color: "#FFFFFF",
    flex: 1,
    fontSize: 18,
    fontWeight: "900",
  },
  closeButton: {
    borderColor: "#FFFFFF66",
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 42,
    paddingHorizontal: 14,
  },
  closeButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "800",
  },
  video: {
    backgroundColor: "#000000",
    flex: 1,
  },
  playerNote: {
    color: "#E5D9F1",
    fontSize: 12,
    lineHeight: 18,
    marginTop: 12,
    textAlign: "center",
  },
  playbackError: {
    backgroundColor: "#FFF0F2",
    borderRadius: 10,
    color: "#A3202C",
    fontSize: 13,
    lineHeight: 19,
    marginTop: 12,
    padding: 12,
  },
});
