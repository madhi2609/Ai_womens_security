import { Text, View } from "react-native";

import ModuleLayout, { moduleStyles as styles } from "../components/ModuleLayout";

const content = {
  Settings: {
    title: "Settings",
    subtitle: "Personalize your SafeSteps experience",
    message:
      "Settings are not available yet. Your account and safety preferences have not been changed.",
  },
  HelpSupport: {
    title: "Help & Support",
    subtitle: "We're here to help",
    message:
      "In-app support is not configured yet. If you need immediate help, contact local emergency services or someone you trust.",
  },
};

export default function InfoScreen({ navigation, route }) {
  const screen = content[route.name];

  return (
    <ModuleLayout
      navigation={navigation}
      title={screen.title}
      subtitle={screen.subtitle}
    >
      <View style={styles.card}>
        <Text style={styles.heading}>{screen.title}</Text>
        <Text style={styles.body}>{screen.message}</Text>
      </View>
    </ModuleLayout>
  );
}
