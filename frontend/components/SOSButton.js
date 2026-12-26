import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";

const HOLD_SECONDS = 3;

function createRequestId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export default function SOSButton({
  active = true,
  onConfirm,
  onStatusChange,
}) {
  const [status, setStatus] = useState("idle");
  const [secondsRemaining, setSecondsRemaining] = useState(HOLD_SECONDS);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const pulse = useRef(new Animated.Value(1)).current;
  const timer = useRef(null);
  const holdStartedAt = useRef(null);
  const holding = useRef(false);
  const inFlight = useRef(false);
  const requestId = useRef(null);
  const requestGeneration = useRef(0);
  const cancelled = useRef(false);
  const mounted = useRef(true);
  const statusRef = useRef(status);

  statusRef.current = status;

  useEffect(() => {
    onStatusChange?.(status);
  }, [onStatusChange, status]);

  const clearTimer = useCallback(() => {
    if (timer.current) {
      clearInterval(timer.current);
      timer.current = null;
    }
  }, []);

  const cancelBeforeSubmission = useCallback(() => {
    if (
      !["holding", "locating"].includes(statusRef.current)
    ) {
      return;
    }
    clearTimer();
    holding.current = false;
    cancelled.current = true;
    requestGeneration.current += 1;
    inFlight.current = false;
    requestId.current = null;
    if (mounted.current) {
      setSecondsRemaining(HOLD_SECONDS);
      setStatus("cancelled");
    }
  }, [clearTimer]);

  const submitAlert = useCallback(async () => {
    if (!active || inFlight.current) {
      return;
    }
    if (!requestId.current) {
      requestId.current = createRequestId();
    }

    inFlight.current = true;
    cancelled.current = false;
    const generation = ++requestGeneration.current;
    setError("");
    setResult(null);
    setStatus("locating");

    const isCancelled = () =>
      cancelled.current ||
      !mounted.current ||
      generation !== requestGeneration.current;
    const setPhase = (nextPhase) => {
      if (!isCancelled()) {
        setStatus(nextPhase);
      }
    };

    try {
      const response = await onConfirm({
        clientRequestId: requestId.current,
        isCancelled,
        setPhase,
      });
      if (isCancelled() || response?.cancelled) {
        return;
      }
      if (!response?.accepted || !response.alert_id) {
        throw new Error(
          "The server did not confirm that this SOS alert was recorded."
        );
      }
      setResult(response);
      setStatus("confirmed");
    } catch (submitError) {
      if (!isCancelled()) {
        setError(
          submitError instanceof Error
            ? submitError.message
            : "The SOS alert could not be confirmed. Please try again."
        );
        setStatus("failed");
      }
    } finally {
      if (generation === requestGeneration.current) {
        inFlight.current = false;
      }
    }
  }, [active, onConfirm]);

  const startHold = () => {
    if (
      !active ||
      inFlight.current ||
      holding.current ||
      statusRef.current === "confirmed" ||
      statusRef.current === "locating" ||
      statusRef.current === "sending" ||
    ) {
      return;
    }
    clearTimer();
    if (!requestId.current) {
      requestId.current = createRequestId();
    }
    cancelled.current = false;
    holding.current = true;
    holdStartedAt.current = Date.now();
    setError("");
    setSecondsRemaining(HOLD_SECONDS);
    setStatus("holding");
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch((hapticError) => {
      console.warn("Unable to trigger SOS haptic feedback.", hapticError);
    });

    timer.current = setInterval(() => {
      const remaining = Math.max(
        0,
        HOLD_SECONDS - (Date.now() - holdStartedAt.current) / 1000
      );
      setSecondsRemaining(Math.ceil(remaining));
      if (remaining <= 0) {
        clearTimer();
        holding.current = false;
        submitAlert();
      }
    }, 50);
  };

  const releaseHold = () => {
    if (!holding.current) {
      return;
    }
    clearTimer();
    holding.current = false;
    cancelled.current = true;
    requestGeneration.current += 1;
    inFlight.current = false;
    requestId.current = null;
    setSecondsRemaining(HOLD_SECONDS);
    setStatus("cancelled");
  };

  const cancelCountdown = () => {
    clearTimer();
    cancelled.current = true;
    requestGeneration.current += 1;
    inFlight.current = false;
    requestId.current = null;
    setSecondsRemaining(HOLD_SECONDS);
    setStatus("cancelled");
  };

  useEffect(() => {
    mounted.current = true;
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1.04,
          duration: 900,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 900,
          useNativeDriver: true,
        }),
      ])
    );
    animation.start();
    return () => {
      animation.stop();
      mounted.current = false;
      clearTimer();
      cancelled.current = true;
      requestGeneration.current += 1;
    };
  }, [clearTimer, pulse]);

  useEffect(() => {
    if (!active) {
      cancelBeforeSubmission();
    }
  }, [active, cancelBeforeSubmission]);

  if (status === "confirmed") {
    return (
      <View style={styles.stateContainer}>
        <View style={styles.acceptedBadge} accessibilityRole="alert">
          <Text style={styles.acceptedTitle}>Alert recorded by SafeSteps</Text>
          <Text style={styles.acceptedText}>
            {result.message} Reference: {result.alert_id}.
          </Text>
          <Text style={styles.acceptedText}>
            Saved contacts included in the record:{" "}
            {result.emergency_contact_count ?? 0}. No contact notifications
            were sent.
          </Text>
        </View>
      </View>
    );
  }

  if (
    status === "locating" ||
    status === "sending"
  ) {
    const isBusy = status === "locating" || status === "sending";
    const instruction = {
      locating: "Requesting your current location…",
      sending: "Sending your authenticated SOS request…",
    }[status];
    return (
      <View style={styles.stateContainer}>
        <View style={styles.countdownCircle} accessibilityLiveRegion="assertive">
          {isBusy ? (
            <ActivityIndicator color="#FFFFFF" size="large" />
          ) : (
            <Text style={styles.countdownNumber}>{secondsRemaining}</Text>
          )}
          <Text style={styles.countdownCaption}>
            {status === "locating"
                  ? "LOCATION"
                  : "SENDING"}
          </Text>
        </View>
        <Text style={styles.countdownTitle}>{instruction}</Text>
        {status !== "sending" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel SOS before submission"
            onPress={cancelCountdown}
            style={({ pressed }) => [
              styles.cancelButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Text style={styles.cancelButtonText}>Cancel SOS</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.stateContainer}>
      {status === "failed" ? (
        <View style={styles.errorPanel} accessibilityRole="alert">
          <Text style={styles.errorTitle}>Alert not confirmed</Text>
          <Text style={styles.errorText}>{error}</Text>
          <Text style={styles.errorText}>
            Retry by holding the SOS button again. The same request ID is reused
            to avoid creating duplicate records if the last response was lost.
          </Text>
        </View>
      ) : null}
      {status === "cancelled" ? (
        <Text style={styles.cancelledText} accessibilityRole="alert">
          Cancelled — no SOS request was submitted.
        </Text>
      ) : null}
      <Animated.View style={{ transform: [{ scale: pulse }] }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Press and hold the emergency SOS button for three seconds"
          accessibilityHint="Release early to cancel."
          accessibilityState={{ disabled: !active }}
          disabled={!active}
          onPressIn={startHold}
          onPressOut={releaseHold}
          style={({ pressed }) => [
            styles.sosButton,
            pressed && styles.buttonPressed,
            !active && styles.buttonDisabled,
          ]}
        >
          <Text style={styles.sosLabel}>SOS</Text>
          {status === "holding" ? (
            <Text style={styles.holdCountdown}>{secondsRemaining}</Text>
          ) : (
            <Text style={styles.sosCaption}>HOLD 3 SECONDS</Text>
          )}
        </Pressable>
      </Animated.View>
      <Text style={styles.instruction}>
        {status === "holding"
          ? "Keep holding — release now to cancel."
          : "Press and hold for 3 seconds. Release early to cancel."}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stateContainer: {
    alignItems: "center",
    gap: 18,
    width: "100%",
  },
  sosButton: {
    alignItems: "center",
    backgroundColor: "#E53945",
    borderColor: "#FF7A83",
    borderRadius: 124,
    borderWidth: 6,
    elevation: 8,
    height: 248,
    justifyContent: "center",
    shadowColor: "#FF3344",
    shadowOffset: { height: 0, width: 0 },
    shadowOpacity: 0.35,
    shadowRadius: 18,
    width: 248,
  },
  buttonPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.97 }],
  },
  buttonDisabled: {
    opacity: 0.55,
  },
  sosLabel: {
    color: "#FFFFFF",
    fontSize: 58,
    fontWeight: "900",
    letterSpacing: 3,
  },
  sosCaption: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1.5,
    marginTop: 3,
  },
  holdCountdown: {
    color: "#FFFFFF",
    fontSize: 34,
    fontWeight: "900",
    lineHeight: 40,
  },
  instruction: {
    color: "#526078",
    fontSize: 14,
    lineHeight: 21,
    maxWidth: 320,
    textAlign: "center",
  },
  countdownCircle: {
    alignItems: "center",
    backgroundColor: "#351A2A",
    borderColor: "#FF5964",
    borderRadius: 112,
    borderWidth: 4,
    height: 224,
    justifyContent: "center",
    width: 224,
  },
  countdownNumber: {
    color: "#FF727B",
    fontSize: 82,
    fontWeight: "800",
    lineHeight: 92,
  },
  countdownCaption: {
    color: "#F4E8EC",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.4,
    marginTop: 8,
  },
  countdownTitle: {
    color: "#24334C",
    fontSize: 16,
    fontWeight: "700",
    textAlign: "center",
  },
  cancelButton: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderColor: "#B4233A",
    borderRadius: 14,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 52,
    paddingHorizontal: 28,
  },
  cancelButtonText: {
    color: "#A3202C",
    fontSize: 16,
    fontWeight: "800",
  },
  cancelledText: {
    color: "#526078",
    fontSize: 14,
    fontWeight: "700",
    textAlign: "center",
  },
  acceptedBadge: {
    backgroundColor: "#EAF6EE",
    borderColor: "#C9E7D2",
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
    padding: 18,
    width: "100%",
  },
  acceptedTitle: {
    color: "#17643A",
    fontSize: 18,
    fontWeight: "800",
  },
  acceptedText: {
    color: "#285A3C",
    fontSize: 14,
    lineHeight: 21,
  },
  errorPanel: {
    backgroundColor: "#FFF0F2",
    borderColor: "#F2C5CC",
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
    padding: 16,
    width: "100%",
  },
  errorTitle: {
    color: "#A3202C",
    fontSize: 16,
    fontWeight: "800",
  },
  errorText: {
    color: "#8A2633",
    fontSize: 14,
    lineHeight: 21,
  },
});
