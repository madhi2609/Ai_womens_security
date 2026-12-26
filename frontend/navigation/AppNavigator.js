import { createNativeStackNavigator } from "@react-navigation/native-stack";
import {
  ActivityIndicator,
  AppState,
  Animated,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useEffect, useRef } from "react";
import { LinearGradient } from "expo-linear-gradient";

import RegisterScreen from "../screens/RegisterScreen";
import LoginScreen from "../screens/LoginScreen";
import WelcomeScreen from "../screens/WelcomeScreen";
import HomeScreen from "../screens/HomeScreen";
import DashboardScreen from "../screens/DashboardScreen";
import InfoScreen from "../screens/InfoScreen";
import ProfileScreen from "../screens/ProfileScreen";
import ChangePasswordScreen from "../screens/ChangePasswordScreen";
import SOSScreen from "../screens/SOSScreen";
import SafetyMapScreen from "../screens/SafetyMapScreen";
import IncidentReportScreen from "../screens/IncidentReportScreen";
import EmergencyContactsScreen from "../screens/EmergencyContactsScreen";
import OfficerPortalScreen from "../screens/OfficerPortalScreen";
import ChatbotScreen from "../screens/ChatbotScreen";
import ActivityHistoryScreen from "../screens/ActivityHistoryScreen";
import SettingsScreen from "../screens/SettingsScreen";
import ForgotPasswordScreen from "../screens/ForgotPasswordScreen";
import ResetPasswordScreen from "../screens/ResetPasswordScreen";
import WomensSecurityLogo from "../components/WomensSecurityLogo";
import { useAuth } from "../context/AuthContext";
import { useSettings } from "../context/SettingsContext";
import { getActiveUsageSessionId, updateUsageSession } from "../services/safety";

const Stack = createNativeStackNavigator();

export default function AppNavigator() {
  const { isLoading, user } = useAuth();
  const { colors: themeColors, isDark } = useSettings();
  const { width } = useWindowDimensions();
  const loaderProgress = useRef(new Animated.Value(0)).current;
  const usageSessionId = useRef(null);
  const foregroundStartedAt = useRef(null);

  useEffect(() => {
    if (!user) return undefined;
    const send = async (action) => {
      const elapsed = foregroundStartedAt.current == null ? 0 : Math.max(0, Math.min(300, Math.floor((Date.now() - foregroundStartedAt.current) / 1000)));
      try {
        const result = await updateUsageSession({ session_id: usageSessionId.current, foreground_seconds: elapsed, action });
        usageSessionId.current = result.session_id;
        foregroundStartedAt.current = action === "foreground" ? Date.now() : null;
      } catch (error) { if (__DEV__) console.warn("Could not record foreground usage.", error?.message); }
    };
    if (AppState.currentState === "active") send("foreground");
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") send("foreground");
      else if (foregroundStartedAt.current != null) send("background");
    });
    const interval = setInterval(() => { if (foregroundStartedAt.current != null) send("foreground"); }, 60000);
    return () => {
      clearInterval(interval);
      subscription.remove();
      if (foregroundStartedAt.current != null && getActiveUsageSessionId() != null) send("logout");
      usageSessionId.current = null;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!isLoading) return undefined;
    const animation = Animated.loop(
      Animated.timing(loaderProgress, {
        toValue: 1,
        duration: 1200,
        useNativeDriver: true,
      })
    );
    animation.start();
    return () => animation.stop();
  }, [isLoading, loaderProgress]);

  if (isLoading) {
    return (
      <View style={[styles.startup, { backgroundColor: themeColors.background }]}>
        <LinearGradient
          colors={isDark ? ["#28203D", "#111426", "#20172F"] : ["#FFF0F7", "#F8F6FF", "#F1E7FF"]}
          locations={[0, 0.56, 1]}
          style={StyleSheet.absoluteFill}
        />
        <View
          pointerEvents="none"
          style={[
            styles.startupGlow,
            {
              backgroundColor: isDark
                ? "rgba(193, 138, 255, 0.12)"
                : "rgba(236, 22, 123, 0.08)",
              width: Math.min(width * 0.78, 330),
              height: Math.min(width * 0.78, 330),
            },
          ]}
        />
        <View
          style={[
            styles.startupCard,
            {
              backgroundColor: isDark
                ? "rgba(28, 32, 54, 0.92)"
                : "rgba(255, 255, 255, 0.92)",
              borderColor: themeColors.border,
              width: Math.min(width - 48, 390),
            },
          ]}
        >
          <WomensSecurityLogo style={styles.startupLogo} />
          <View
            accessibilityRole="progressbar"
            accessibilityLabel="Loading your SafeSteps account"
            style={styles.loader}
          >
            <ActivityIndicator color={themeColors.primary} size="small" />
            <View
              style={[
                styles.loaderTrack,
                { backgroundColor: themeColors.border },
              ]}
            >
              <Animated.View
                style={[
                  styles.loaderAccent,
                  {
                    transform: [
                      {
                        translateX: loaderProgress.interpolate({
                          inputRange: [0, 1],
                          outputRange: [-75, 75],
                        }),
                      },
                    ],
                  },
                ]}
              >
                <LinearGradient
                  colors={[themeColors.primary, themeColors.secondary]}
                  end={{ x: 1, y: 0 }}
                  start={{ x: 0, y: 0 }}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>
            </View>
          </View>
          <Text style={[styles.startupText, { color: themeColors.muted }]}>
            Preparing your safe space…
          </Text>
        </View>
      </View>
    );
  }

  return (
    <Stack.Navigator
      initialRouteName={user ? "Home" : "Login"}
      screenOptions={{
        headerStyle: { backgroundColor: themeColors.background },
        headerTintColor: themeColors.text,
        headerTitleStyle: { fontWeight: "700" },
        contentStyle: { backgroundColor: themeColors.background },
      }}
    >
      {user ? (
        <>
          <Stack.Screen
            name="Home"
            component={HomeScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="Dashboard"
            component={DashboardScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="Profile"
            component={ProfileScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ headerShown: false }} />
          <Stack.Screen
            name="SOS"
            component={SOSScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="SafetyMap"
            component={SafetyMapScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="IncidentReport"
            component={IncidentReportScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="EmergencyContacts"
            component={EmergencyContactsScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="OfficerPortal"
            component={OfficerPortalScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="Chatbot"
            component={ChatbotScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen name="ActivityHistory" component={ActivityHistoryScreen} options={{ headerShown: false }} />
          <Stack.Screen
            name="Settings"
            component={SettingsScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="HelpSupport"
            component={InfoScreen}
            options={{ headerShown: false }}
          />
        </>
      ) : (
        <>
          <Stack.Screen
            name="Login"
            component={LoginScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} options={{ headerShown: false }} />
          <Stack.Screen name="ResetPassword" component={ResetPasswordScreen} options={{ headerShown: false }} />
          <Stack.Screen
            name="Welcome"
            component={WelcomeScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="Register"
            component={RegisterScreen}
            options={{ headerShown: false }}
          />
        </>
      )}
    </Stack.Navigator>
  );
}

const styles = StyleSheet.create({
  startup: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    overflow: "hidden",
    padding: 20,
  },
  startupGlow: {
    borderRadius: 200,
    opacity: 0.85,
    position: "absolute",
  },
  startupCard: {
    alignItems: "center",
    borderRadius: 30,
    borderWidth: 1,
    elevation: 8,
    paddingHorizontal: 24,
    paddingVertical: 24,
    shadowColor: "#5B287D",
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.1,
    shadowRadius: 24,
  },
  startupLogo: {
    height: 260,
    maxWidth: 330,
    width: "100%",
  },
  loader: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    marginTop: 2,
    width: "62%",
  },
  loaderTrack: {
    borderRadius: 4,
    height: 5,
    overflow: "hidden",
    width: 140,
  },
  loaderAccent: {
    borderRadius: 4,
    height: "100%",
    width: "45%",
  },
  startupText: {
    fontSize: 14,
    fontWeight: "600",
    marginTop: 13,
    textAlign: "center",
  },
});
