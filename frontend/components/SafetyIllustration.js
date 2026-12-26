import { StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";

export default function SafetyIllustration({ compact = false }) {
  return (
    <View
      accessible
      accessibilityLabel="Illustration of a woman standing safely beside a protective shield and lock"
      style={[styles.canvas, compact && styles.compact]}
    >
      <View style={[styles.orb, styles.orbLeft]} />
      <View style={[styles.orb, styles.orbRight]} />
      <View style={styles.sparkleOne} />
      <View style={styles.sparkleTwo} />
      <View style={styles.ground} />
      <View style={styles.woman}>
        <View style={styles.hairBack} />
        <View style={styles.head} />
        <View style={styles.hairTop} />
        <View style={styles.hairSide} />
        <View style={styles.neck} />
        <LinearGradient
          colors={["#EC167B", "#B824A2"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.body}
        />
        <View style={styles.armLeft} />
        <View style={styles.armRight} />
        <View style={styles.legLeft} />
        <View style={styles.legRight} />
        <View style={styles.shoeLeft} />
        <View style={styles.shoeRight} />
      </View>
      <View style={styles.shield}>
        <LinearGradient
          colors={["#FFFFFF", "#F5E9FF"]}
          style={styles.shieldInner}
        >
          <View style={styles.lockShackle} />
          <LinearGradient
            colors={["#EC167B", "#7417C9"]}
            style={styles.lockBody}
          >
            <View style={styles.keyhole} />
          </LinearGradient>
        </LinearGradient>
      </View>
      <View style={styles.captionBadge}>
        <Text style={styles.captionBadgeText}>SAFE • STRONG • SUPPORTED</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  canvas: {
    alignSelf: "center",
    backgroundColor: "#FFF0F7",
    borderRadius: 36,
    height: 300,
    maxWidth: 440,
    overflow: "hidden",
    position: "relative",
    width: "100%",
  },
  compact: {
    height: 260,
  },
  orb: {
    borderRadius: 200,
    position: "absolute",
  },
  orbLeft: {
    backgroundColor: "#FCE1F0",
    height: 175,
    left: -40,
    top: 5,
    width: 175,
  },
  orbRight: {
    backgroundColor: "#EAD8FF",
    height: 220,
    right: -50,
    top: 25,
    width: 220,
  },
  sparkleOne: {
    backgroundColor: "#EC167B",
    borderRadius: 4,
    height: 8,
    left: "18%",
    position: "absolute",
    top: "26%",
    transform: [{ rotate: "45deg" }],
    width: 8,
  },
  sparkleTwo: {
    backgroundColor: "#7417C9",
    borderRadius: 3,
    height: 6,
    position: "absolute",
    right: "16%",
    top: "28%",
    transform: [{ rotate: "45deg" }],
    width: 6,
  },
  ground: {
    backgroundColor: "#F0D6E7",
    borderRadius: 100,
    bottom: 35,
    height: 18,
    left: "12%",
    position: "absolute",
    right: "12%",
  },
  woman: {
    bottom: 45,
    height: 215,
    left: "24%",
    position: "absolute",
    width: 116,
  },
  hairBack: {
    backgroundColor: "#302344",
    borderRadius: 42,
    height: 91,
    left: 26,
    position: "absolute",
    top: 5,
    width: 70,
  },
  head: {
    backgroundColor: "#D99575",
    borderRadius: 26,
    height: 61,
    left: 32,
    position: "absolute",
    top: 15,
    width: 52,
    zIndex: 2,
  },
  hairTop: {
    backgroundColor: "#302344",
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    height: 31,
    left: 29,
    position: "absolute",
    top: 8,
    transform: [{ rotate: "-8deg" }],
    width: 61,
    zIndex: 3,
  },
  hairSide: {
    backgroundColor: "#302344",
    borderBottomLeftRadius: 22,
    borderBottomRightRadius: 18,
    height: 58,
    left: 27,
    position: "absolute",
    top: 29,
    width: 16,
    zIndex: 3,
  },
  neck: {
    backgroundColor: "#D99575",
    height: 20,
    left: 48,
    position: "absolute",
    top: 68,
    width: 23,
    zIndex: 1,
  },
  body: {
    borderTopLeftRadius: 37,
    borderTopRightRadius: 37,
    height: 87,
    left: 21,
    position: "absolute",
    top: 79,
    width: 91,
    zIndex: 2,
  },
  armLeft: {
    backgroundColor: "#D99575",
    borderRadius: 12,
    height: 79,
    left: 14,
    position: "absolute",
    top: 91,
    transform: [{ rotate: "12deg" }],
    width: 18,
    zIndex: 1,
  },
  armRight: {
    backgroundColor: "#D99575",
    borderRadius: 12,
    height: 75,
    left: 97,
    position: "absolute",
    top: 91,
    transform: [{ rotate: "-14deg" }],
    width: 18,
    zIndex: 1,
  },
  legLeft: {
    backgroundColor: "#4A356B",
    borderBottomLeftRadius: 11,
    borderBottomRightRadius: 11,
    height: 48,
    left: 38,
    position: "absolute",
    top: 157,
    width: 25,
    zIndex: 2,
  },
  legRight: {
    backgroundColor: "#4A356B",
    borderBottomLeftRadius: 11,
    borderBottomRightRadius: 11,
    height: 48,
    left: 69,
    position: "absolute",
    top: 157,
    width: 25,
    zIndex: 2,
  },
  shoeLeft: {
    backgroundColor: "#302344",
    borderRadius: 8,
    bottom: 0,
    height: 11,
    left: 31,
    position: "absolute",
    width: 36,
  },
  shoeRight: {
    backgroundColor: "#302344",
    borderRadius: 8,
    bottom: 0,
    height: 11,
    left: 64,
    position: "absolute",
    width: 38,
  },
  shield: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderBottomLeftRadius: 60,
    borderBottomRightRadius: 60,
    borderColor: "#E6C8FA",
    borderTopLeftRadius: 45,
    borderTopRightRadius: 45,
    borderWidth: 3,
    elevation: 5,
    height: 136,
    justifyContent: "center",
    position: "absolute",
    right: "13%",
    top: "30%",
    transform: [{ rotate: "4deg" }],
    width: 112,
  },
  shieldInner: {
    alignItems: "center",
    borderBottomLeftRadius: 48,
    borderBottomRightRadius: 48,
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
    height: "85%",
    justifyContent: "center",
    width: "84%",
  },
  lockShackle: {
    borderColor: "#7417C9",
    borderTopLeftRadius: 15,
    borderTopRightRadius: 15,
    borderWidth: 5,
    height: 28,
    marginBottom: -3,
    width: 33,
  },
  lockBody: {
    alignItems: "center",
    borderRadius: 10,
    height: 39,
    justifyContent: "center",
    width: 47,
  },
  keyhole: {
    backgroundColor: "#FFFFFF",
    borderRadius: 5,
    height: 10,
    width: 10,
  },
  captionBadge: {
    alignSelf: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    bottom: 16,
    elevation: 3,
    paddingHorizontal: 14,
    paddingVertical: 8,
    position: "absolute",
  },
  captionBadgeText: {
    color: "#7417C9",
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 1,
  },
});
