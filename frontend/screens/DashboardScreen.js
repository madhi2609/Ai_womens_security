import { useCallback, useRef } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect } from "@react-navigation/native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";

import { useAuth } from "../context/AuthContext";
import { useSettings } from "../context/SettingsContext";
import { translate } from "../localization/translations";

const modules = [
  {
    title: "Send SOS",
    description: "Trigger an emergency alert",
    route: "SOS",
    icon: "!",
    colors: ["#F04452", "#C82449"],
  },
  {
    title: "Safety Map",
    description: "Find nearby places and plan safe routes",
    route: "SafetyMap",
    icon: "⌖",
    colors: ["#19A7C7", "#1672B7"],
  },
  {
    title: "Report Incident",
    description: "Document a safety incident",
    route: "IncidentReport",
    icon: "▤",
    colors: ["#F39A36", "#E36D28"],
  },
  {
    title: "Emergency Contacts",
    description: "Manage your priority contacts",
    route: "EmergencyContacts",
    icon: "♡",
    colors: ["#36A879", "#218259"],
  },
  {
    title: "Officer Evidence Portal",
    description: "Authorized access for rescue officers",
    route: "OfficerPortal",
    icon: "◇",
    colors: ["#5869D6", "#4142A8"],
  },
  {
    titleKey: "chat.cardTitle",
    descriptionKey: "chat.cardDescription",
    route: "Chatbot",
    icon: "✦",
    colors: ["#974DD1", "#7032B6"],
  },
  { title: "My Activity History", description: "Review your safety and account activity", route: "ActivityHistory", icon: "◷", colors: ["#667085", "#344054"] },
];

function ModuleCard({ item, width, onPress }) {
  const { preferences } = useSettings();
  const language = preferences.language;
  const title = item.titleKey ? translate(language, item.titleKey) : item.title;
  const description = item.descriptionKey ? translate(language, item.descriptionKey) : item.description;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${description}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        { width },
        pressed && styles.cardPressed,
      ]}
    >
      <LinearGradient
        colors={item.colors}
        end={{ x: 1, y: 1 }}
        start={{ x: 0, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.iconContainer}>
        <Text accessible={false} style={styles.icon}>
          {item.icon}
        </Text>
      </View>
      <Text style={styles.cardTitle}>{title}</Text>
      <Text style={styles.cardDescription}>{description}</Text>
    </Pressable>
  );
}

export default function DashboardScreen({ navigation }) {
  const { user } = useAuth();
  const { width: windowWidth } = useWindowDimensions();
  const navigationLocked = useRef(false);
  const contentWidth = Math.min(windowWidth - 40, 680);
  const cardWidth = (contentWidth - 14) / 2;
  const name = typeof user?.name === "string" ? user.name.trim() : "";
  const initials = name
    ? name
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part.charAt(0).toUpperCase())
        .join("")
    : "U";

  useFocusEffect(
    useCallback(() => {
      navigationLocked.current = false;
    }, [])
  );

  const openModule = (route) => {
    if (navigationLocked.current) {
      return;
    }

    navigationLocked.current = true;
    navigation.navigate(route);
  };

  const returnToHome = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    navigation.navigate("Home");
  };

  return (
    <SafeAreaView edges={["top", "bottom"]} style={styles.safeArea}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to home and navigation menu"
          onPress={returnToHome}
          style={styles.headerButton}
        >
          <Text style={styles.backIcon}>‹</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Dashboard</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open my profile"
          onPress={() => navigation.navigate("Profile")}
          style={styles.avatarButton}
        >
          <LinearGradient
            colors={["#EC167B", "#7417C9"]}
            style={styles.avatar}
          >
            <Text style={styles.avatarText}>{initials}</Text>
          </LinearGradient>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.content, { width: contentWidth }]}>
          <View style={styles.intro}>
            <Text style={styles.eyebrow}>SAFESTEPS</Text>
            <Text style={styles.heading}>Your Safety, Our Priority</Text>
            <Text style={styles.subtitle}>
              Choose a safety feature to continue.
            </Text>
          </View>

          <View style={styles.grid}>
            {modules.map((item) => (
              <ModuleCard
                key={item.route}
                item={item}
                onPress={() => openModule(item.route)}
                width={cardWidth}
              />
            ))}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: "#F8F6FF",
    flex: 1,
  },
  header: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderBottomColor: "#F1EAF5",
    borderBottomWidth: StyleSheet.hairlineWidth,
    elevation: 2,
    flexDirection: "row",
    minHeight: 64,
    paddingHorizontal: 14,
    shadowColor: "#101B3A",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
  },
  headerButton: {
    alignItems: "center",
    borderRadius: 13,
    height: 46,
    justifyContent: "center",
    width: 46,
  },
  backIcon: {
    color: "#101B3A",
    fontSize: 39,
    lineHeight: 43,
    marginTop: -4,
  },
  headerTitle: {
    color: "#101B3A",
    flex: 1,
    fontSize: 19,
    fontWeight: "900",
    marginLeft: 8,
  },
  avatarButton: {
    alignItems: "center",
    height: 46,
    justifyContent: "center",
    width: 46,
  },
  avatar: {
    alignItems: "center",
    borderColor: "#F5D9ED",
    borderRadius: 20,
    borderWidth: 2,
    height: 38,
    justifyContent: "center",
    width: 38,
  },
  avatarText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "900",
  },
  scrollContent: {
    alignItems: "center",
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 28,
    paddingBottom: 32,
  },
  content: {
    alignSelf: "center",
    gap: 24,
    maxWidth: 680,
  },
  intro: {
    alignItems: "center",
    gap: 9,
  },
  eyebrow: {
    color: "#7417C9",
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1.5,
  },
  heading: {
    color: "#101B3A",
    fontSize: 24,
    fontWeight: "900",
    letterSpacing: -0.3,
    textAlign: "center",
  },
  subtitle: {
    color: "#687386",
    fontSize: 14,
    textAlign: "center",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 14,
    justifyContent: "center",
  },
  card: {
    alignItems: "center",
    borderRadius: 20,
    elevation: 5,
    height: 190,
    justifyContent: "center",
    overflow: "hidden",
    paddingHorizontal: 12,
    paddingVertical: 15,
    shadowColor: "#101B3A",
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.16,
    shadowRadius: 9,
  },
  cardPressed: {
    opacity: 0.88,
    transform: [{ scale: 0.98 }],
  },
  iconContainer: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.2)",
    borderColor: "rgba(255,255,255,0.35)",
    borderRadius: 28,
    borderWidth: 1,
    height: 56,
    justifyContent: "center",
    marginBottom: 12,
    width: 56,
  },
  icon: {
    color: "#FFFFFF",
    fontSize: 31,
    fontWeight: "800",
    textAlign: "center",
  },
  cardTitle: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "900",
    lineHeight: 19,
    minHeight: 38,
    textAlign: "center",
  },
  cardDescription: {
    color: "rgba(255,255,255,0.94)",
    fontSize: 11,
    lineHeight: 15,
    marginTop: 3,
    textAlign: "center",
  },
});
