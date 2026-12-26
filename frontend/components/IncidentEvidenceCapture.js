import React, { useRef, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { CameraView } from "expo-camera";

export default function IncidentEvidenceCapture({ visible, mode, onCaptured, onClose }) {
  const camera = useRef(null);
  const [busy, setBusy] = useState(false);
  const capture = async () => {
    if (busy || !camera.current) return;
    setBusy(true);
    try {
      if (mode === "photo") {
        const result = await camera.current.takePictureAsync({ quality: 0.85 });
        if (!result?.uri) throw new Error("Camera did not return an image.");
        await onCaptured({ uri: result.uri, mimeType: "image/jpeg", name: `incident-${Date.now()}.jpg`, fileName: `incident-${Date.now()}.jpg`, type: "photo", capturedAt: new Date().toISOString() });
      } else {
        const result = await camera.current.recordAsync({ maxDuration: 10, maxFileSize: 50 * 1024 * 1024 });
        if (!result?.uri) throw new Error("Camera did not return a video.");
        await onCaptured({ uri: result.uri, mimeType: "video/mp4", name: `incident-${Date.now()}.mp4`, fileName: `incident-${Date.now()}.mp4`, type: "video", capturedAt: new Date().toISOString() });
      }
      onClose();
    } catch (error) {
      await onCaptured(null, error.message || "Evidence capture failed.");
    } finally { setBusy(false); }
  };
  return <Modal visible={visible} onRequestClose={onClose} animationType="slide">
    <View style={styles.root}>
      <CameraView ref={camera} style={StyleSheet.absoluteFill} mode={mode === "video" ? "video" : "picture"} mute={false} />
      <View style={styles.controls}>
        <Text style={styles.note}>{mode === "video" ? "Video recording stops after 10 seconds." : "Capture incident photo."}</Text>
        <Pressable style={styles.button} disabled={busy} onPress={capture}><Text style={styles.buttonText}>{busy ? "Working…" : mode === "video" ? "Record up to 10 seconds" : "Take photo"}</Text></Pressable>
        {mode === "video" && camera.current?.stopRecording ? <Pressable style={styles.button} onPress={() => camera.current?.stopRecording()}><Text style={styles.buttonText}>Stop recording</Text></Pressable> : null}
        <Pressable onPress={onClose}><Text style={styles.cancel}>Cancel</Text></Pressable>
      </View>
    </View>
  </Modal>;
}
const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: "#111" }, controls: { marginTop: "auto", padding: 24, gap: 14, backgroundColor: "#111B" }, note: { color: "white", textAlign: "center" }, button: { padding: 15, borderRadius: 10, backgroundColor: "#D81B60", alignItems: "center" }, buttonText: { color: "white", fontWeight: "700" }, cancel: { textAlign: "center", color: "white", padding: 10 } });
