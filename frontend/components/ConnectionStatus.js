import { StyleSheet, Text, View } from "react-native";

import { colors } from "../constants/colors";

const statusStyles = {
  connected: {
    backgroundColor: colors.successBackground,
    color: colors.success,
    label: "Connected",
  },
  checking: {
    backgroundColor: colors.pendingBackground,
    color: colors.pending,
    label: "Checking connection...",
  },
  disconnected: {
    backgroundColor: colors.errorBackground,
    color: colors.error,
    label: "Could not reach the backend",
  },
};

export default function ConnectionStatus({ status, message }) {
  const appearance = statusStyles[status];

  return (
    <View
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      style={[styles.card, { backgroundColor: appearance.backgroundColor }]}
    >
      <View style={[styles.dot, { backgroundColor: appearance.color }]} />
      <View style={styles.copy}>
        <Text style={[styles.title, { color: appearance.color }]}>
          Backend: {appearance.label}
        </Text>
        {message ? <Text style={styles.message}>{message}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: "flex-start",
    borderRadius: 14,
    flexDirection: "row",
    gap: 12,
    padding: 16,
    width: "100%",
  },
  dot: {
    borderRadius: 5,
    height: 10,
    marginTop: 4,
    width: 10,
  },
  copy: {
    flex: 1,
  },
  title: {
    fontSize: 15,
    fontWeight: "700",
  },
  message: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 4,
  },
});
