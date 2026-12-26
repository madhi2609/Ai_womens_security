import { Component } from "react";
import {
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
} from "react-native";

export default class AppErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("SafeSteps failed to render.", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <SafeAreaView style={styles.container}>
          <View style={styles.content}>
            <Text style={styles.title}>SafeSteps couldn’t open</Text>
            <Text style={styles.message}>
              Close and reopen the app. If this keeps happening, connect the
              device to the development computer and check its Android logs.
            </Text>
            {__DEV__ ? (
              <Text selectable style={styles.error}>
                {this.state.error.message}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={() => this.setState({ error: null })}
              style={({ pressed }) => [
                styles.retryButton,
                pressed && styles.retryPressed,
              ]}
            >
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        </SafeAreaView>
      );
    }

    return this.props.children;
  }
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: "#F8F6FF",
    flex: 1,
    justifyContent: "center",
    padding: 24,
  },
  content: {
    alignSelf: "center",
    gap: 16,
    maxWidth: 460,
    width: "100%",
  },
  title: {
    color: "#101B3A",
    fontSize: 24,
    fontWeight: "800",
  },
  message: {
    color: "#687386",
    fontSize: 15,
    lineHeight: 23,
  },
  error: {
    color: "#7417C9",
    fontSize: 12,
    lineHeight: 18,
  },
  retryButton: {
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#EC167B",
    borderRadius: 12,
    justifyContent: "center",
    marginTop: 8,
    minHeight: 48,
    paddingHorizontal: 24,
  },
  retryPressed: {
    opacity: 0.85,
  },
  retryText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
});
