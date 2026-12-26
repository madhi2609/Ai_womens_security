import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";

import WomensSecurityLogo from "../components/WomensSecurityLogo";

export default function WelcomeScreen({ navigation }) {
  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <StatusBar style="dark" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.content}>
          <WomensSecurityLogo style={styles.logo} />

          <View style={styles.copy}>
            <Text style={styles.heading}>Your Safety,</Text>
            <Text style={[styles.heading, styles.headingHighlight]}>
              Our Priority
            </Text>
            <Text style={styles.description}>
              A smarter and safer tomorrow for every woman.
            </Text>
          </View>

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => navigation.navigate("Register")}
              style={({ pressed }) => [
                styles.primaryButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <LinearGradient
                colors={["#EC167B", "#7417C9"]}
                end={{ x: 1, y: 0.5 }}
                start={{ x: 0, y: 0.5 }}
                style={StyleSheet.absoluteFill}
              />
              <Text style={styles.primaryButtonText}>Get Started</Text>
              <Text style={styles.buttonArrow}>›</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => navigation.navigate("Login")}
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed && styles.secondaryPressed,
              ]}
            >
              <Text style={styles.secondaryButtonText}>
                I already have an account? <Text style={styles.pink}>Login</Text>
              </Text>
            </Pressable>
          </View>

          <View style={styles.reassurance}>
            <View style={styles.reassuranceDot} />
            <Text style={styles.reassuranceText}>
              Your safety and privacy matter.
            </Text>
            <View style={styles.reassuranceDot} />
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
  scrollContent: {
    alignItems: "center",
    flexGrow: 1,
    paddingHorizontal: 22,
    paddingVertical: 16,
  },
  content: {
    alignItems: "center",
    gap: 20,
    maxWidth: 460,
    width: "100%",
  },
  logo: {
    alignSelf: "center",
    height: 300,
    maxWidth: 360,
    width: "100%",
  },
  copy: {
    alignItems: "center",
    gap: 7,
  },
  pink: {
    color: "#EC167B",
  },
  heading: {
    color: "#101B3A",
    fontSize: 30,
    fontWeight: "900",
    letterSpacing: -0.5,
    lineHeight: 35,
    marginTop: 5,
    textAlign: "center",
  },
  headingHighlight: {
    color: "#EC167B",
    marginTop: -7,
  },
  description: {
    color: "#687386",
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
  },
  actions: {
    gap: 11,
    width: "100%",
  },
  primaryButton: {
    alignItems: "center",
    borderRadius: 16,
    elevation: 5,
    flexDirection: "row",
    height: 56,
    justifyContent: "center",
    overflow: "hidden",
    shadowColor: "#7417C9",
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.2,
    shadowRadius: 9,
  },
  primaryButtonText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "800",
  },
  buttonArrow: {
    color: "#FFFFFF",
    fontSize: 25,
    fontWeight: "500",
    marginLeft: 10,
    marginTop: -2,
  },
  buttonPressed: {
    opacity: 0.88,
  },
  secondaryButton: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderColor: "#E8D5F8",
    borderRadius: 16,
    borderWidth: 1,
    height: 54,
    justifyContent: "center",
  },
  secondaryPressed: {
    backgroundColor: "#FFF0F7",
  },
  secondaryButtonText: {
    color: "#687386",
    fontSize: 13,
    fontWeight: "700",
  },
  reassurance: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    paddingVertical: 4,
  },
  reassuranceDot: {
    backgroundColor: "#EC167B",
    borderRadius: 3,
    height: 5,
    width: 5,
  },
  reassuranceText: {
    color: "#687386",
    fontSize: 11,
  },
});
