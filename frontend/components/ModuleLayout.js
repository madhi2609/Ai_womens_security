import {
  Pressable,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSettings } from "../context/SettingsContext";

export default function ModuleLayout({
  navigation,
  title,
  subtitle,
  keyboardAvoiding = false,
  scrollable = true,
  headerWrap = false,
  headerRight,
  contentStyle,
  children,
}) {
  const { colors, preferences } = useSettings();
  const textScale = preferences.textSize === "large" ? 1.15 : 1;
  const styles = makeLayoutStyles(colors, textScale);
  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <View style={[styles.header, headerWrap && styles.headerWrap]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to previous screen"
          onPress={() => navigation.goBack()}
          style={styles.backButton}
        >
          <Text style={styles.backLabel}>‹</Text>
        </Pressable>
        <View style={[styles.headerCopy, headerWrap && styles.headerCopyWrap]}>
          <Text style={[styles.title, headerWrap && styles.titleWrap]}>{title}</Text>
          {subtitle ? <Text style={[styles.subtitle, headerWrap && styles.subtitleWrap]}>{subtitle}</Text> : null}
        </View>
        {headerRight}
      </View>
      <KeyboardAvoidingView
        enabled={keyboardAvoiding}
        behavior={keyboardAvoiding ? (Platform.OS === "ios" ? "padding" : "height") : undefined}
        style={{ flex: 1 }}
      >
        {scrollable ? (
          <ScrollView
            contentContainerStyle={[styles.content, contentStyle]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {children}
          </ScrollView>
        ) : (
          <View style={[styles.content, contentStyle]}>{children}</View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export const moduleStyles = StyleSheet.create({
  safeArea: {
    backgroundColor: "#F8F6FF",
    flex: 1,
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderColor: "#F0E7F4",
    borderRadius: 20,
    borderWidth: 1,
    gap: 14,
    padding: 18,
  },
  heading: {
    color: "#101B3A",
    fontSize: 17,
    fontWeight: "800",
  },
  body: {
    color: "#687386",
    fontSize: 14,
    lineHeight: 21,
  },
  label: {
    color: "#101B3A",
    fontSize: 13,
    fontWeight: "700",
  },
  input: {
    backgroundColor: "#FFFFFF",
    borderColor: "#DDE3EC",
    borderRadius: 12,
    borderWidth: 1,
    color: "#16233B",
    fontSize: 15,
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  multiline: {
    minHeight: 120,
    textAlignVertical: "top",
  },
  button: {
    alignItems: "center",
    backgroundColor: "#EC167B",
    borderRadius: 13,
    justifyContent: "center",
    minHeight: 50,
    paddingHorizontal: 18,
  },
  buttonDisabled: {
    opacity: 0.55,
  },
  buttonText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "800",
  },
  secondaryButton: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderColor: "#DDE3EC",
    borderRadius: 13,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 16,
  },
  secondaryButtonText: {
    color: "#34415A",
    fontSize: 14,
    fontWeight: "700",
  },
  error: {
    backgroundColor: "#FFF0F2",
    borderColor: "#F2C5CC",
    borderRadius: 12,
    borderWidth: 1,
    color: "#A3202C",
    fontSize: 14,
    lineHeight: 20,
    padding: 13,
  },
  success: {
    backgroundColor: "#EAF6EE",
    borderColor: "#C9E7D2",
    borderRadius: 12,
    borderWidth: 1,
    color: "#24734A",
    fontSize: 14,
    lineHeight: 20,
    padding: 13,
  },
  row: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
  },
});

function makeLayoutStyles(colors, textScale) {
  return StyleSheet.create({
  safeArea: {
    backgroundColor: colors.background,
    flex: 1,
  },
  header: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 12,
    minHeight: 76,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  backButton: {
    alignItems: "center",
    borderRadius: 22,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  headerRight: {
    alignItems: "center",
    borderRadius: 22,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  backLabel: {
    color: colors.text,
    fontSize: 36,
    lineHeight: 40,
    marginTop: -4,
  },
  headerCopy: {
    flex: 1,
    gap: 2,
  },
  title: {
    color: colors.text,
    fontSize: 21 * textScale,
    fontWeight: "800",
  },
  subtitle: {
    color: colors.muted,
    fontSize: 12 * textScale,
  },
  headerWrap: { alignItems: "flex-start" },
  headerCopyWrap: { flexShrink: 1, paddingTop: 3 },
  titleWrap: { flexShrink: 1, lineHeight: 27 * textScale },
  subtitleWrap: { flexShrink: 1, lineHeight: 17 * textScale },
  content: {
    alignSelf: "center",
    gap: 16,
    maxWidth: 560,
    padding: 20,
    paddingBottom: 36,
    width: "100%",
  },
  });
}
