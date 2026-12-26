import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { CameraView } from "expo-camera";
import { File } from "expo-file-system";
import { SafeAreaView } from "react-native-safe-area-context";

import { uploadSOSEvidence } from "../services/safety";

export default function SOSEvidenceCapture({
  alertId,
  onComplete,
  onRecordingReady,
  onStatus,
  onUploadProgress,
  durationSeconds = 60,
}) {
  const cameraRef = useRef(null);
  const startedRef = useRef(false);
  const finishedRef = useRef(false);
  const intervalRef = useRef(null);
  const [secondsRemaining, setSecondsRemaining] = useState(durationSeconds);
  const [phase, setPhase] = useState("Camera initializing");

  const finish = useCallback(
    async (result) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      startedRef.current = false;
      try {
        await onComplete(result);
      } catch (error) {
        console.error(
          `[SOS evidence] stage=completion_handler_failed alert_id=${alertId} exception_type=${error?.name || "Error"}`
        );
      }
    },
    [alertId, onComplete]
  );

  const startCapture = useCallback(async () => {
    if (startedRef.current) return;
    const camera = cameraRef.current;
    if (!camera) {
      const error = new Error("The Expo CameraView was not ready to record.");
      console.error(
        `[SOS evidence] stage=camera_ref_missing exception_type=${error.name} stack=${error.stack || "unavailable"}`
      );
      finish({ status: "failed", uri: null, error: error.message });
      return;
    }
    if (typeof camera.recordAsync !== "function") {
      const error = new Error(
        "CameraView.recordAsync is unavailable in the installed Android development build. Rebuild the app with the installed Expo Camera version."
      );
      console.error(
        `[SOS evidence] stage=record_api_unavailable method=recordAsync exception_type=${error.name} stack=${error.stack || "unavailable"}`
      );
      finish({ status: "failed", uri: null, error: error.message });
      return;
    }
    startedRef.current = true;
    finishedRef.current = false;
    console.info(
      `[SOS evidence] stage=camera_ready alert_id=${alertId} record_api=available`
    );
    setPhase("Camera ready");
    onStatus("camera_ready");
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (!startedRef.current || !cameraRef.current) return;
    setPhase("Recording");
    onStatus("recording");
    const startedAt = Date.now();
    intervalRef.current = setInterval(() => {
      const remaining = Math.max(
        0,
        durationSeconds - Math.floor((Date.now() - startedAt) / 1000)
      );
      setSecondsRemaining(remaining);
    }, 200);

    let uploadUri = null;
    try {
      console.info(`[SOS evidence] stage=recording_started alert_id=${alertId}`);
      const recording = await camera.recordAsync({
        maxDuration: durationSeconds,
        maxFileSize: 50 * 1024 * 1024,
      });
      if (!recording?.uri) {
        throw new Error("The camera did not return a recorded video.");
      }
      const recordingUri = recording.uri;
      if (
        typeof recordingUri !== "string" ||
        !recordingUri.startsWith("file://")
      ) {
        throw new Error(
          "The camera did not return a valid local video file URI."
        );
      }
      const videoFile = new File(recordingUri);
      if (!videoFile.exists || videoFile.size <= 0) {
        throw new Error("The recorded video file is missing or empty.");
      }
      console.info(
        `[SOS evidence] stage=recording_finalized uri_scheme=file size_bytes=${videoFile.size}`
      );

      if (typeof onRecordingReady !== "function") {
        throw new Error("The recording cannot be uploaded until a durable retry copy is prepared.");
      }
      setPhase("Saving evidence");
      onStatus("saving");
      uploadUri = await onRecordingReady(recordingUri);
      if (typeof uploadUri !== "string" || !uploadUri.startsWith("file://")) {
        throw new Error("The durable evidence file URI is invalid.");
      }
      console.info(`[SOS evidence] stage=recording_completed alert_id=${alertId}`);
      setPhase("Uploading evidence…");
      onStatus("uploading");
      try {
        const stored = await uploadSOSEvidence(alertId, uploadUri, onUploadProgress);
        onStatus("stored");
        finish({ status: "stored", uri: uploadUri, evidence: stored });
      } catch (error) {
        onStatus("failed");
        console.warn(
          `[SOS evidence] stage=upload_failed exception_type=${error?.name || "Error"} stack=${error?.stack || "unavailable"}`
        );
        finish({
          status: "failed",
          uri: uploadUri,
          error:
            error instanceof Error
              ? error.message
              : "Evidence upload failed. The SOS alert remains recorded.",
        });
      }
    } catch (error) {
      onStatus("failed");
      console.warn(
        `[SOS evidence] stage=recording_failed exception_type=${error?.name || "Error"} stack=${error?.stack || "unavailable"}`
      );
      finish({
        status: "failed",
        uri: uploadUri,
        error:
          error instanceof Error
            ? error.message
            : "The evidence recording could not be completed.",
      });
    }
  }, [alertId, durationSeconds, finish, onRecordingReady, onStatus, onUploadProgress]);

  useEffect(
    () => () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      if (startedRef.current) {
        const camera = cameraRef.current;
        if (camera && typeof camera.stopRecording === "function") {
          startedRef.current = false;
          console.info(
            `[SOS evidence] stage=recording_interrupted action=stop_recording alert_id=${alertId}`
          );
          camera.stopRecording();
        } else {
          console.error(
            `[SOS evidence] stage=stop_api_unavailable alert_id=${alertId} method=stopRecording`
          );
        }
      }
    },
    [alertId]
  );

  return (
    <Modal
      animationType="slide"
      onRequestClose={() => {
        if (startedRef.current) {
          cameraRef.current?.stopRecording?.();
          return;
        }
        finish({ status: "failed", uri: null, error: "Evidence capture was interrupted." });
      }}
      statusBarTranslucent
      visible
    >
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <Text style={styles.title}>SOS evidence capture</Text>
          <Text style={styles.notice}>
            Visible {durationSeconds}-second video with audio. Recording is only active for this
            confirmed SOS event.
          </Text>
        </View>

        <View style={styles.preview}>
          <CameraView
            ref={cameraRef}
            style={StyleSheet.absoluteFill}
            facing="back"
            mode="video"
            mute={false}
            onCameraReady={startCapture}
            onMountError={({ nativeEvent }) => {
              const message =
                nativeEvent?.message || "The Android camera could not be opened.";
              onStatus("failed");
              console.error(
                `[SOS evidence] stage=camera_mount_failed alert_id=${alertId} exception_type=CameraMountError message=${message}`
              );
              finish({ status: "failed", uri: null, error: message });
            }}
          />
          {phase === "Recording" ? (
            <View style={styles.recordingBadge}>
              <View style={styles.recordingDot} />
              <Text style={styles.recordingText}>
                RECORDING · {secondsRemaining}s
              </Text>
            </View>
          ) : (
            <View style={styles.preparing}>
              <ActivityIndicator color="#FFFFFF" size="large" />
              <Text style={styles.phaseText}>{phase}</Text>
            </View>
          )}
        </View>
        {phase === "Recording" ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Stop SOS evidence recording"
            onPress={() => cameraRef.current?.stopRecording?.()}
            style={styles.stopButton}
          >
            <Text style={styles.stopButtonText}>Stop recording</Text>
          </TouchableOpacity>
        ) : null}
        <Text style={styles.guidance}>
          Keep the app open while the recording is captured and uploaded.
        </Text>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: "#101B3A",
    flex: 1,
    justifyContent: "center",
    padding: 20,
  },
  header: {
    gap: 8,
    marginBottom: 20,
  },
  title: {
    color: "#FFFFFF",
    fontSize: 22,
    fontWeight: "900",
  },
  notice: {
    color: "#E5D9F1",
    fontSize: 14,
    lineHeight: 20,
  },
  preview: {
    alignSelf: "center",
    aspectRatio: 3 / 4,
    backgroundColor: "#26344F",
    borderColor: "#EC167B",
    borderRadius: 20,
    borderWidth: 2,
    maxHeight: "62%",
    overflow: "hidden",
    width: "100%",
  },
  recordingBadge: {
    alignItems: "center",
    alignSelf: "center",
    backgroundColor: "rgba(16,27,58,0.82)",
    borderRadius: 18,
    flexDirection: "row",
    gap: 8,
    marginTop: 16,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  recordingDot: {
    backgroundColor: "#FF304F",
    borderRadius: 6,
    height: 10,
    width: 10,
  },
  recordingText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "900",
  },
  preparing: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    backgroundColor: "rgba(16,27,58,0.45)",
    gap: 12,
    justifyContent: "center",
  },
  phaseText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
  guidance: {
    color: "#E5D9F1",
    fontSize: 13,
    lineHeight: 19,
    marginTop: 18,
    textAlign: "center",
  },
  stopButton: {
    alignSelf: "center",
    backgroundColor: "#EC167B",
    borderRadius: 14,
    marginTop: 18,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  stopButtonText: { color: "#FFFFFF", fontSize: 15, fontWeight: "800" },
});
