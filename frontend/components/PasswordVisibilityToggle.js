import { Pressable, StyleSheet, View } from "react-native";

/** A small, dependency-free eye / eye-off control for password fields. */
export default function PasswordVisibilityToggle({
  visible,
  onPress,
  label = "password",
  color = "#7417C9",
}) {
  const action = visible ? "Hide" : "Show";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${action} ${label}`}
      accessibilityHint={visible ? "Hides the entered text." : "Shows the entered text."}
      accessibilityState={{ expanded: visible }}
      hitSlop={8}
      onPress={onPress}
      style={styles.button}
    >
      <View pointerEvents="none" style={styles.icon}>
        <View style={[styles.eye, { borderColor: color }]}>
          <View style={[styles.pupil, { backgroundColor: color }]} />
        </View>
        {visible ? <View style={[styles.slash, { backgroundColor: color }]} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: "center",
    height: 48,
    justifyContent: "center",
    minWidth: 48,
  },
  icon: {
    alignItems: "center",
    height: 24,
    justifyContent: "center",
    width: 28,
  },
  eye: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 2,
    height: 15,
    justifyContent: "center",
    width: 23,
  },
  pupil: {
    borderRadius: 4,
    height: 6,
    width: 6,
  },
  slash: {
    height: 2,
    position: "absolute",
    transform: [{ rotate: "-42deg" }],
    width: 29,
  },
});
