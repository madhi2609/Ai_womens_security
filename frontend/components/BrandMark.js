import { StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";

export default function BrandMark({ size = 48 }) {
  return (
    <LinearGradient
      colors={["#EC167B", "#7417C9"]}
      end={{ x: 1, y: 1 }}
      start={{ x: 0, y: 0 }}
      style={[
        styles.logo,
        { borderRadius: size * 0.34, height: size, width: size },
      ]}
    >
      <View style={[styles.shield, { borderRadius: size * 0.2 }]}>
        <Text
          accessibilityLabel="SafeSteps shield logo"
          style={[styles.check, { fontSize: size * 0.52 }]}
        >
          ✓
        </Text>
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  logo: {
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#7417C9",
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  shield: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.2)",
    height: "70%",
    justifyContent: "center",
    width: "70%",
  },
  check: {
    color: "#FFFFFF",
    fontWeight: "900",
    lineHeight: 30,
  },
});
