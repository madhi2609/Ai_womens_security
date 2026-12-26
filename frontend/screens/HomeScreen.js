import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Animated,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useRoute } from "@react-navigation/native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";

import BrandMark from "../components/BrandMark";
import SafetyIllustration from "../components/SafetyIllustration";
import WomensSecurityLogo from "../components/WomensSecurityLogo";
import { useAuth } from "../context/AuthContext";
import { useSettings } from "../context/SettingsContext";
import { translate } from "../localization/translations";

const safetyModules = [
  {
    route: "SOS",
    title: "Send SOS",
    icon: "!",
    description: "Raise an emergency alert and notify your saved contacts.",
    steps: [
      ["1", "Open Send SOS", "Choose Send SOS from the navigation menu.", "↗"],
      ["2", "Press and hold", "Hold the SOS control continuously for 3 seconds. A shorter hold is cancelled.", "●"],
      ["3", "Wait for confirmation", "SafeSteps requests your current GPS location and submits the alert. It reports whether the backend confirms the alert; if GPS is unavailable, it can submit without coordinates.", "⌖"],
      ["4", "Contact notification", "The app attempts to text your saved priority contacts using the device SIM. Android may ask for SMS permission. The app can report Android acceptance, but carrier delivery confirmation is unavailable.", "♡"],
    ],
  },
  {
    route: "SafetyMap",
    title: "Safety Map",
    icon: "⌖",
    description: "Plan a route and see public places along the way.",
    steps: [
      ["1", "Open the map", "Allow foreground location access when prompted to use your current position as the route start.", "⌖"],
      ["2", "Choose start and destination", "Use the place search fields and select a matching place. If GPS is unavailable, enter a starting place yourself.", "⌕"],
      ["3", "Find the route", "Request a driving route to display it on the map.", "➜"],
      ["4", "Review nearby places", "The map lists mapped public places along the route, such as schools, hospitals and police stations. OpenStreetMap listings can be incomplete; these are not verified safe locations.", "＋"],
    ],
  },
  {
    route: "IncidentReport",
    title: "Report Incident",
    icon: "▤",
    description: "Record incident details and attach supporting evidence.",
    steps: [
      ["1", "Describe the incident", "Enter an incident title, location, severity and a detailed description. Choose whether to submit anonymously.", "▤"],
      ["2", "Add evidence if available", "Capture a photo or video with the requested camera or microphone permissions, or select photos from your library. Photo uploads support JPEG and PNG.", "▧"],
      ["3", "Review and submit", "Submit the report. If an alert flags it for review, confirm whether you want to continue.", "✓"],
      ["4", "Check the result", "The app confirms report receipt and separately reports evidence upload status; retry if an upload is incomplete.", "◷"],
    ],
  },
  {
    route: "EmergencyContacts",
    title: "Emergency Contacts",
    icon: "♡",
    description: "Manage up to three contacts in priority order.",
    steps: [
      ["1", "Add a contact", "Tap Add Contact, then enter a name and valid Indian mobile number. Up to 3 contacts can be saved.", "＋"],
      ["2", "Edit contact details", "Change the name or phone number in its contact card.", "✎"],
      ["3", "Set priority", "Contacts are prioritized by their displayed order: Priority 1, then Priority 2, then Priority 3.", "★"],
      ["4", "Save or delete", "Tap Save Changes to update your list. Tap Delete on a contact and confirm to remove it.", "⌫"],
    ],
  },
  {
    route: "OfficerPortal",
    title: "Officer Evidence Portal",
    icon: "◇",
    description: "Secure evidence access for authorized officers.",
    steps: [
      ["1", "Sign in as an officer", "Enter your officer ID or email and password. A regular member account does not grant officer access.", "▣"],
      ["2", "Review available records", "After authentication, view the SOS evidence and incident records available to your officer session; use filters to find records.", "≡"],
      ["3", "Open evidence details", "Select a record and use its View or Play action. Access is authenticated and recorded in the officer audit log.", "⌕"],
      ["4", "Manage evidence securely", "Use the portal’s permitted download/share or delete controls as required. Deletion is permanent and requires confirmation.", "◇"],
    ],
  },
  {
    route: "Chatbot",
    title: "Safety Assistant",
    icon: "✦",
    description: "Ask the AI assistant for safety guidance in a conversation.",
    steps: [
      ["1", "Open the assistant", "Choose Safety Assistant to open the account-based chat.", "✦"],
      ["2", "Ask a question", "Type your question in the message box, or choose a suggested prompt.", "✎"],
      ["3", "Read the guidance", "Tap Send and wait for the AI-generated reply. The app shows an error if the service cannot respond.", "☏"],
      ["4", "Continue the conversation", "Send another message in the same chat, start a new chat, or reopen a conversation from its history.", "↻"],
    ],
  },
];

const primaryItems = [
  { label: "Dashboard", route: "Dashboard", icon: "⌂" },
  { label: "Send SOS", route: "SOS", icon: "!" },
  { label: "Safety Map", route: "SafetyMap", icon: "⌖" },
  { label: "Report Incident", route: "IncidentReport", icon: "▤" },
  { label: "Emergency Contacts", route: "EmergencyContacts", icon: "♡" },
  { label: "Officer Evidence Portal", route: "OfficerPortal", icon: "◇" },
  { label: "Safety Assistant", route: "Chatbot", icon: "✦" },
];

primaryItems.push({ label: "My Activity History", route: "ActivityHistory", icon: "◷" });

const accountItems = [
  { label: "My Profile", route: "Profile", icon: "●" },
  { label: "Settings", route: "Settings", icon: "⚙" },
  { label: "Help & Support", route: "HelpSupport", icon: "?" },
];

const drawerLabelKeys = {
  Dashboard: "nav.dashboard",
  SOS: "nav.sos",
  SafetyMap: "nav.map",
  IncidentReport: "nav.report",
  EmergencyContacts: "nav.contacts",
  OfficerPortal: "nav.officer",
  Chatbot: "nav.chatbot",
  ActivityHistory: "nav.activityHistory",
  Profile: "nav.profile",
  Settings: "nav.settings",
  HelpSupport: "nav.help",
};

function DrawerItem({ item, selected, onPress, disabled, colors }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        drawerStyles.item,
        { backgroundColor: selected ? colors.accent : "transparent" },
        selected && drawerStyles.itemSelected,
        pressed && !disabled && drawerStyles.itemPressed,
      ]}
    >
      <View style={[
        drawerStyles.itemIcon,
        { backgroundColor: selected ? colors.accent : colors.background },
        selected && drawerStyles.iconSelected,
      ]}>
        <Text style={[
          drawerStyles.iconText,
          { color: selected ? colors.primary : colors.muted },
          selected && drawerStyles.iconTextSelected,
        ]}>
          {item.icon}
        </Text>
      </View>
      <Text
        numberOfLines={1}
        style={[
          drawerStyles.itemLabel,
          { color: selected ? colors.primary : colors.text },
          selected && drawerStyles.itemLabelSelected,
        ]}
      >
        {item.label}
      </Text>
      {selected ? <View style={drawerStyles.selectedMark} /> : null}
    </Pressable>
  );
}

export default function HomeScreen({ navigation }) {
  const { signOut, user } = useAuth();
  const { colors, preferences, isDark } = useSettings();
  const t = (key) => translate(preferences.language, key);
  const route = useRoute();
  const { width } = useWindowDimensions();
  const drawerWidth = Math.min(width * 0.86, 340);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedModule, setSelectedModule] = useState(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const drawerX = useRef(new Animated.Value(-drawerWidth)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const displayName = typeof user?.name === "string" ? user.name.trim() : "";
  const displayEmail = typeof user?.email === "string" ? user.email.trim() : "";
  const currentRoute = route.name;
  const selectedRoute = currentRoute === "Home" ? "Dashboard" : currentRoute;

  useEffect(() => {
    if (drawerOpen) {
      drawerX.setValue(-drawerWidth);
      backdropOpacity.setValue(0);
      Animated.parallel([
        Animated.spring(drawerX, {
          toValue: 0,
          damping: 24,
          stiffness: 220,
          mass: 0.85,
          useNativeDriver: true,
        }),
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 220,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [backdropOpacity, drawerOpen, drawerWidth, drawerX]);

  const closeDrawer = (afterClose) => {
    Animated.parallel([
      Animated.timing(drawerX, {
        toValue: -drawerWidth,
        duration: 190,
        useNativeDriver: true,
      }),
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 190,
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) {
        setDrawerOpen(false);
        afterClose?.();
      }
    });
  };

  const navigateFromDrawer = (route) => {
    if (route === currentRoute) {
      closeDrawer();
      return;
    }
    closeDrawer(() => navigation.navigate(route));
  };

  const confirmSignOut = () => {
    Alert.alert(
      "Log out?",
      "You will need to sign in again to access your SafeSteps account.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Log out",
          style: "destructive",
          onPress: async () => {
            setIsSigningOut(true);
            try {
              await signOut();
            } catch (error) {
              if (__DEV__) {
                console.error(
                  "Sign out failed while clearing the saved session.",
                  error
                );
              }
              Alert.alert(
                "Log out failed",
                error instanceof Error
                  ? error.message
                  : "Unable to clear your saved session. Please try again."
              );
              setIsSigningOut(false);
            }
          },
        },
      ]
    );
  };

  const initials = displayName
    ? displayName
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part.charAt(0).toUpperCase())
        .join("")
    : "U";

  return (
    <SafeAreaView edges={["top", "bottom"]} style={[styles.safeArea, { backgroundColor: colors.background }]}>
      <StatusBar style={isDark ? "light" : "dark"} />
      <View style={[styles.header, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open navigation menu"
          onPress={() => setDrawerOpen(true)}
          style={styles.headerButton}
        >
          <Text style={[styles.hamburger, { color: colors.text }]}>☰</Text>
        </Pressable>
        {currentRoute === "Dashboard" ? (
          <Text style={[styles.dashboardHeaderTitle, { color: colors.text }]}>{t("nav.dashboard")}</Text>
        ) : (
          <View style={styles.headerBrand}>
            <BrandMark size={34} />
            <Text numberOfLines={1} style={styles.headerTitle}>
              AI Women&apos;s <Text style={styles.headerPink}>Security</Text>
            </Text>
          </View>
        )}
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
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.greeting}>
          <Text style={[styles.eyebrow, { color: colors.secondary }]}>YOUR SAFETY COMPANION</Text>
          <Text style={[styles.welcomeTitle, { color: colors.muted }]}>
            Welcome back{displayName ? `, ${displayName}` : ""}{" "}
            <Text accessibilityLabel="smiling face">☺</Text>
          </Text>
          <Text style={[styles.heading, { color: colors.text }]}>Your Safety, Our Priority</Text>
          <Text style={[styles.subtitle, { color: colors.primary }]}>Stay safe, stay empowered.</Text>
        </View>

        <SafetyIllustration compact />

        <View style={styles.modulesSection}>
          {selectedModule ? (
            <View style={styles.instructionPanel}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setSelectedModule(null)}
                style={styles.backButton}
              >
                <Text style={styles.backButtonText}>‹  Back to all modules</Text>
              </Pressable>
              <View style={styles.instructionTitleRow}>
                <View style={styles.moduleIconLarge}>
                  <Text style={styles.moduleIconLargeText}>{selectedModule.icon}</Text>
                </View>
                <View style={styles.instructionTitleCopy}>
                  <Text style={styles.sectionEyebrow}>QUICK GUIDE</Text>
                  <Text style={styles.instructionTitle}>{selectedModule.title}</Text>
                </View>
              </View>
              <Text style={styles.instructionDescription}>{selectedModule.description}</Text>
              <View style={styles.stepsList}>
                {selectedModule.steps.map(([number, title, description, icon]) => (
                  <View key={number} style={styles.stepRow}>
                    <View style={styles.stepNumber}><Text style={styles.stepNumberText}>{number}</Text></View>
                    <View style={styles.stepIcon}><Text style={styles.stepIconText}>{icon}</Text></View>
                    <View style={styles.stepCopy}>
                      <Text style={styles.stepTitle}>{title}</Text>
                      <Text style={styles.stepDescription}>{description}</Text>
                    </View>
                  </View>
                ))}
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => navigation.navigate(selectedModule.route)}
                style={({ pressed }) => [styles.openModuleButton, pressed && styles.moduleCardPressed]}
              >
                <Text style={styles.openModuleButtonText}>Open {selectedModule.title}  ›</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <View style={styles.modulesHeading}>
                <Text style={styles.sectionEyebrow}>SAFE STEPS, MADE SIMPLE</Text>
                <Text style={styles.modulesTitle}>Safety Modules – Learn How to Use</Text>
                <Text style={styles.modulesSubtitle}>Choose a guide to see how each feature works.</Text>
              </View>
              <View style={styles.moduleGrid}>
                {safetyModules.map((item) => (
                  <Pressable
                    key={item.route}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.title}. ${item.description} Show instructions.`}
                    onPress={() => setSelectedModule(item)}
                    style={({ pressed }) => [styles.moduleCard, pressed && styles.moduleCardPressed]}
                  >
                    <View style={styles.moduleCardTop}>
                      <View style={styles.moduleIcon}><Text style={styles.moduleIconText}>{item.icon}</Text></View>
                      <Text style={styles.moduleCardArrow}>›</Text>
                    </View>
                    <Text style={styles.moduleCardTitle}>{item.title}</Text>
                    <Text style={styles.moduleCardDescription}>{item.description}</Text>
                    <Text style={styles.moduleCardLink}>View steps  ›</Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}
        </View>

        <View style={[styles.quoteCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <LinearGradient
            colors={isDark ? [colors.surface, colors.accent] : ["#FFF0F7", "#F3EAFF"]}
            end={{ x: 1, y: 1 }}
            start={{ x: 0, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
          <View style={[styles.quoteMark, { backgroundColor: colors.background }]}>
            <Text style={[styles.quoteMarkText, { color: colors.primary }]}>“</Text>
          </View>
          <View style={styles.quoteCopy}>
            <Text style={[styles.quoteText, { color: colors.text }]}>
              A safer you builds a stronger tomorrow.
            </Text>
            <Text style={[styles.quoteCaption, { color: colors.secondary }]}>YOUR SAFETY. YOUR STRENGTH.</Text>
          </View>
          <Text style={[styles.quoteHeart, { color: colors.primary }]}>♡</Text>
        </View>
        <Text style={[styles.footerText, { color: colors.muted }]}>
          Here for you, every step of the way.
        </Text>
      </ScrollView>

      <Modal
        animationType="none"
        onRequestClose={() => closeDrawer()}
        statusBarTranslucent
        transparent
        visible={drawerOpen}
      >
        <View style={drawerStyles.modal}>
          <Animated.View
            pointerEvents="none"
            style={[
              drawerStyles.backdrop,
              { opacity: backdropOpacity },
            ]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close navigation menu"
            onPress={() => closeDrawer()}
            style={StyleSheet.absoluteFill}
          />
          <Animated.View
            accessibilityViewIsModal
            style={[
              drawerStyles.panel,
              { backgroundColor: colors.surface },
              { width: drawerWidth, transform: [{ translateX: drawerX }] },
            ]}
          >
            <SafeAreaView edges={["top", "bottom"]} style={drawerStyles.safeArea}>
              <View style={drawerStyles.topRow}>
                <View style={drawerStyles.brand}>
                  <WomensSecurityLogo style={drawerStyles.brandLogo} />
                  <View style={drawerStyles.brandCopy}>
                    <Text style={[drawerStyles.brandTitle, { color: colors.text }]}>SafeSteps</Text>
                    <Text style={drawerStyles.brandSubtitle}>
                      AI WOMEN&apos;S SECURITY
                    </Text>
                  </View>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close navigation menu"
                  onPress={() => closeDrawer()}
                  style={[drawerStyles.closeButton, { backgroundColor: colors.accent }]}
                >
                  <Text style={[drawerStyles.closeText, { color: colors.secondary }]}>×</Text>
                </Pressable>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open my profile"
                onPress={() => navigateFromDrawer("Profile")}
                style={[drawerStyles.userCard, { backgroundColor: colors.accent, borderColor: colors.border }]}
              >
                <LinearGradient
                  colors={["#EC167B", "#7417C9"]}
                  style={drawerStyles.userAvatar}
                >
                  <Text style={drawerStyles.userAvatarText}>{initials}</Text>
                </LinearGradient>
                <View style={drawerStyles.userCopy}>
                  <Text numberOfLines={1} style={[drawerStyles.userName, { color: colors.text }]}>
                    {displayName || "SafeSteps member"}
                  </Text>
                  <Text numberOfLines={1} style={[drawerStyles.userEmail, { color: colors.muted }]}>
                    {displayEmail || user?.phone || "View your profile"}
                  </Text>
                </View>
                <Text style={drawerStyles.profileArrow}>›</Text>
              </Pressable>

              <ScrollView
                contentContainerStyle={drawerStyles.menu}
                showsVerticalScrollIndicator={false}
              >
                {primaryItems.map((item) => (
                  <DrawerItem
                    key={item.route}
                    disabled={isSigningOut}
                    item={{ ...item, label: t(drawerLabelKeys[item.route]) }}
                    selected={selectedRoute === item.route}
                    colors={colors}
                    onPress={() => navigateFromDrawer(item.route)}
                  />
                ))}
                <View style={drawerStyles.divider} />
                {accountItems.map((item) => (
                  <DrawerItem
                    key={item.route}
                    disabled={isSigningOut}
                    item={{ ...item, label: t(drawerLabelKeys[item.route]) }}
                    selected={selectedRoute === item.route}
                    colors={colors}
                    onPress={() => navigateFromDrawer(item.route)}
                  />
                ))}
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: isSigningOut, busy: isSigningOut }}
                  disabled={isSigningOut}
                  onPress={confirmSignOut}
                  style={({ pressed }) => [
                    drawerStyles.item,
                    drawerStyles.logoutItem,
                    pressed && drawerStyles.itemPressed,
                    isSigningOut && drawerStyles.disabledItem,
                  ]}
                >
                  <View style={[drawerStyles.itemIcon, drawerStyles.logoutIcon]}>
                    <Text style={[drawerStyles.iconText, drawerStyles.logoutText]}>
                      ↪
                    </Text>
                  </View>
                  <Text style={[drawerStyles.itemLabel, drawerStyles.logoutText]}>
                    {isSigningOut ? "Logging out…" : "Logout"}
                  </Text>
                </Pressable>
              </ScrollView>

              <View style={drawerStyles.drawerFooter}>
                <Text style={[drawerStyles.footerBrand, { color: colors.secondary }]}>SafeSteps</Text>
                <Text style={[drawerStyles.footerVersion, { color: colors.muted }]}>
                  YOUR SAFETY, OUR PRIORITY
                </Text>
              </View>
            </SafeAreaView>
          </Animated.View>
        </View>
      </Modal>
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
    gap: 8,
    minHeight: 66,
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
  hamburger: {
    color: "#101B3A",
    fontSize: 23,
    fontWeight: "700",
  },
  headerBrand: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 8,
    minWidth: 0,
  },
  headerTitle: {
    color: "#EC167B",
    flexShrink: 1,
    fontSize: 15,
    fontWeight: "900",
  },
  dashboardHeaderTitle: {
    color: "#101B3A",
    flex: 1,
    fontSize: 19,
    fontWeight: "900",
    marginLeft: 8,
  },
  headerPink: {
    color: "#EC167B",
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
  content: {
    alignItems: "center",
    alignSelf: "center",
    gap: 21,
    maxWidth: 560,
    paddingHorizontal: 22,
    paddingTop: 27,
    paddingBottom: 34,
    width: "100%",
  },
  greeting: {
    alignItems: "center",
    gap: 8,
  },
  eyebrow: {
    color: "#7417C9",
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1.5,
  },
  welcomeTitle: {
    color: "#687386",
    fontSize: 16,
    fontWeight: "700",
    textAlign: "center",
  },
  heading: {
    color: "#101B3A",
    fontSize: 26,
    fontWeight: "900",
    letterSpacing: -0.4,
    textAlign: "center",
  },
  subtitle: {
    color: "#EC167B",
    fontSize: 14,
    fontWeight: "700",
  },
  modulesSection: {
    gap: 16,
    width: "100%",
  },
  modulesHeading: {
    alignItems: "center",
    backgroundColor: "#101B3A",
    borderRadius: 16,
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 14,
  },
  sectionEyebrow: {
    color: "#D78BFF",
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 1.3,
  },
  modulesTitle: {
    color: "#FFFFFF",
    fontSize: 20,
    fontWeight: "900",
    lineHeight: 26,
    textAlign: "center",
  },
  modulesSubtitle: {
    color: "#E1DCEB",
    fontSize: 12,
    lineHeight: 18,
    textAlign: "center",
  },
  moduleGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    justifyContent: "space-between",
    width: "100%",
  },
  moduleCard: {
    backgroundColor: "#FFFFFF",
    borderColor: "#E9DDF2",
    borderRadius: 17,
    borderWidth: 1,
    flexBasis: "47%",
    flexGrow: 1,
    gap: 8,
    minHeight: 164,
    padding: 13,
    shadowColor: "#24103A",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
  },
  moduleCardPressed: {
    opacity: 0.78,
    transform: [{ scale: 0.99 }],
  },
  moduleCardTop: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  moduleIcon: {
    alignItems: "center",
    backgroundColor: "#F4EAFE",
    borderRadius: 13,
    height: 38,
    justifyContent: "center",
    width: 38,
  },
  moduleIconText: {
    color: "#7417C9",
    fontSize: 22,
    fontWeight: "800",
  },
  moduleCardArrow: {
    color: "#EC167B",
    fontSize: 24,
    fontWeight: "700",
  },
  moduleCardTitle: {
    color: "#101B3A",
    fontSize: 13,
    fontWeight: "900",
    lineHeight: 17,
  },
  moduleCardDescription: {
    color: "#687386",
    flexGrow: 1,
    fontSize: 11,
    lineHeight: 16,
  },
  moduleCardLink: {
    color: "#7417C9",
    fontSize: 10,
    fontWeight: "900",
    paddingTop: 2,
  },
  instructionPanel: {
    backgroundColor: "#FFFFFF",
    borderColor: "#E9DDF2",
    borderRadius: 20,
    borderWidth: 1,
    gap: 14,
    padding: 17,
    width: "100%",
  },
  backButton: {
    alignSelf: "flex-start",
    paddingBottom: 2,
    paddingRight: 8,
    paddingTop: 2,
  },
  backButtonText: {
    color: "#7417C9",
    fontSize: 12,
    fontWeight: "800",
  },
  instructionTitleRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
  },
  moduleIconLarge: {
    alignItems: "center",
    backgroundColor: "#F4EAFE",
    borderRadius: 16,
    height: 50,
    justifyContent: "center",
    width: 50,
  },
  moduleIconLargeText: {
    color: "#7417C9",
    fontSize: 27,
    fontWeight: "800",
  },
  instructionTitleCopy: {
    flex: 1,
    gap: 3,
  },
  instructionTitle: {
    color: "#101B3A",
    fontSize: 19,
    fontWeight: "900",
  },
  instructionDescription: {
    color: "#687386",
    fontSize: 12,
    lineHeight: 18,
  },
  stepsList: {
    gap: 14,
    paddingTop: 2,
  },
  stepRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 11,
  },
  stepNumber: {
    alignItems: "center",
    backgroundColor: "#FFF0F7",
    borderRadius: 13,
    height: 27,
    justifyContent: "center",
    width: 27,
  },
  stepNumberText: {
    color: "#EC167B",
    fontSize: 12,
    fontWeight: "900",
  },
  stepCopy: {
    flex: 1,
    gap: 3,
  },
  stepIcon: {
    alignItems: "center",
    backgroundColor: "#F7F3FB",
    borderRadius: 11,
    height: 27,
    justifyContent: "center",
    width: 27,
  },
  stepIconText: {
    color: "#7417C9",
    fontSize: 15,
    fontWeight: "800",
  },
  stepTitle: {
    color: "#101B3A",
    fontSize: 12,
    fontWeight: "900",
  },
  stepDescription: {
    color: "#687386",
    fontSize: 11,
    lineHeight: 17,
  },
  openModuleButton: {
    alignItems: "center",
    backgroundColor: "#7417C9",
    borderRadius: 13,
    marginTop: 2,
    minHeight: 46,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  openModuleButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "900",
  },
  quoteCard: {
    alignItems: "center",
    borderColor: "#F2E1F3",
    borderRadius: 20,
    borderWidth: 1,
    flexDirection: "row",
    gap: 12,
    minHeight: 94,
    overflow: "hidden",
    paddingHorizontal: 15,
    paddingVertical: 15,
    width: "100%",
  },
  quoteMark: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    height: 42,
    justifyContent: "center",
    width: 42,
  },
  quoteMarkText: {
    color: "#EC167B",
    fontSize: 39,
    fontWeight: "900",
    lineHeight: 48,
    marginTop: 8,
  },
  quoteCopy: {
    flex: 1,
    gap: 6,
  },
  quoteText: {
    color: "#101B3A",
    fontSize: 14,
    fontWeight: "800",
    lineHeight: 20,
  },
  quoteCaption: {
    color: "#7417C9",
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 1,
  },
  quoteHeart: {
    color: "#EC167B",
    fontSize: 24,
  },
  footerText: {
    color: "#687386",
    fontSize: 12,
    textAlign: "center",
  },
});

const drawerStyles = StyleSheet.create({
  modal: {
    flex: 1,
    justifyContent: "flex-start",
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(16, 27, 58, 0.52)",
  },
  panel: {
    backgroundColor: "#FFFFFF",
    elevation: 18,
    flex: 1,
    shadowColor: "#101B3A",
    shadowOffset: { width: 5, height: 0 },
    shadowOpacity: 0.18,
    shadowRadius: 18,
  },
  safeArea: {
    flex: 1,
  },
  topRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    minHeight: 76,
    paddingHorizontal: 17,
  },
  brand: {
    alignItems: "center",
    flexDirection: "row",
    gap: 11,
  },
  brandLogo: {
    height: 72,
    width: 62,
  },
  brandCopy: {
    gap: 3,
  },
  brandTitle: {
    color: "#101B3A",
    fontSize: 18,
    fontWeight: "900",
  },
  brandSubtitle: {
    color: "#7417C9",
    fontSize: 8,
    fontWeight: "900",
    letterSpacing: 1,
  },
  closeButton: {
    alignItems: "center",
    backgroundColor: "#FFF0F7",
    borderRadius: 20,
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  closeText: {
    color: "#7417C9",
    fontSize: 28,
    fontWeight: "400",
    lineHeight: 31,
    marginTop: -2,
  },
  userCard: {
    alignItems: "center",
    backgroundColor: "#FFF7FB",
    borderColor: "#F8E2EF",
    borderRadius: 17,
    borderWidth: 1,
    flexDirection: "row",
    gap: 11,
    marginBottom: 17,
    marginHorizontal: 15,
    minHeight: 74,
    paddingHorizontal: 12,
  },
  userAvatar: {
    alignItems: "center",
    borderRadius: 21,
    height: 42,
    justifyContent: "center",
    width: 42,
  },
  userAvatarText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "900",
  },
  userCopy: {
    flex: 1,
    gap: 3,
  },
  userName: {
    color: "#101B3A",
    fontSize: 14,
    fontWeight: "800",
  },
  userEmail: {
    color: "#687386",
    fontSize: 11,
  },
  profileArrow: {
    color: "#EC167B",
    fontSize: 25,
  },
  menu: {
    paddingBottom: 12,
    paddingHorizontal: 11,
  },
  item: {
    alignItems: "center",
    borderRadius: 13,
    flexDirection: "row",
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 11,
  },
  itemSelected: {
    backgroundColor: "#FFF0F7",
  },
  itemPressed: {
    backgroundColor: "#F8F1FC",
  },
  itemIcon: {
    alignItems: "center",
    backgroundColor: "#F8F6FF",
    borderRadius: 11,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  iconSelected: {
    backgroundColor: "#FFE0EF",
  },
  iconText: {
    color: "#687386",
    fontSize: 19,
    fontWeight: "700",
  },
  iconTextSelected: {
    color: "#EC167B",
  },
  itemLabel: {
    color: "#26324B",
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
  },
  itemLabelSelected: {
    color: "#EC167B",
    fontWeight: "800",
  },
  selectedMark: {
    backgroundColor: "#EC167B",
    borderRadius: 2,
    height: 19,
    width: 3,
  },
  divider: {
    backgroundColor: "#EEE8F2",
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 10,
    marginVertical: 12,
  },
  logoutItem: {
    marginTop: 5,
  },
  logoutIcon: {
    backgroundColor: "#FFF0F2",
  },
  logoutText: {
    color: "#C12C50",
  },
  disabledItem: {
    opacity: 0.55,
  },
  drawerFooter: {
    alignItems: "center",
    borderTopColor: "#F1EAF5",
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 15,
    paddingVertical: 13,
  },
  footerBrand: {
    color: "#7417C9",
    fontSize: 12,
    fontWeight: "900",
  },
  footerVersion: {
    color: "#9AA2B0",
    fontSize: 8,
    fontWeight: "800",
    letterSpacing: 1,
    marginTop: 3,
  },
});
