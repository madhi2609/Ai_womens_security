import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useColorScheme } from "react-native";

const STORAGE_KEY = "safesteps_preferences_v1";
const DEFAULTS = {
  theme: "system",
  language: "en",
  chatLanguage: "en",
  chatSpokenResponses: false,
  textSize: "normal",
  notifications: {
    emergency: true,
    reminders: true,
    general: true,
  },
};

const light = {
  background: "#F8F6FF",
  surface: "#FFFFFF",
  text: "#101B3A",
  muted: "#687386",
  primary: "#EC167B",
  secondary: "#7417C9",
  border: "#E8D5F8",
  accent: "#FFF0F7",
  success: "#24734A",
  error: "#A63D40",
};

const dark = {
  background: "#111426",
  surface: "#1C2036",
  text: "#F3F1FF",
  muted: "#B7BCD0",
  primary: "#FF5CA8",
  secondary: "#C18AFF",
  border: "#38334F",
  accent: "#34253C",
  success: "#8CD5A8",
  error: "#FF9CA5",
};

const SettingsContext = createContext(null);

export function SettingsProvider({ children }) {
  const systemScheme = useColorScheme();
  const [preferences, setPreferences] = useState(DEFAULTS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((saved) => {
        if (!active || !saved) return;
        const parsed = JSON.parse(saved);
        setPreferences({
          ...DEFAULTS,
          ...parsed,
          notifications: { ...DEFAULTS.notifications, ...parsed.notifications },
        });
      })
      .catch((error) => {
        console.warn("Could not restore SafeSteps preferences.", error?.message || error);
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const updatePreferences = async (patch) => {
    const next = {
      ...preferences,
      ...patch,
      notifications: {
        ...preferences.notifications,
        ...(patch.notifications || {}),
      },
    };
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setPreferences(next);
    return next;
  };

  const resetPreferences = async () => {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULTS));
    setPreferences(DEFAULTS);
  };

  const colorScheme =
    preferences.theme === "system" ? systemScheme : preferences.theme;
  const value = useMemo(
    () => ({
      preferences,
      loaded,
      colors: colorScheme === "dark" ? dark : light,
      isDark: colorScheme === "dark",
      updatePreferences,
      resetPreferences,
    }),
    [preferences, loaded, colorScheme]
  );

  return (
    <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
  );
}

export function useSettings() {
  const context = useContext(SettingsContext);
  if (!context) {
    throw new Error("useSettings must be used within a SettingsProvider.");
  }
  return context;
}

export { DEFAULTS as DEFAULT_SETTINGS };
