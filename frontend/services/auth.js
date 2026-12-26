import { apiRequest } from "./api";
import AsyncStorage from "@react-native-async-storage/async-storage";

const TOKEN_KEY = "safesteps_access_token";
const OFFICER_TOKEN_KEY = "safesteps_officer_access_token";
const REBUILD_MESSAGE =
  "Secure token storage is missing from this Android app build. Rebuild and install the development app with `npx expo run:android`, then start Metro again.";

function getSecureStore() {
  let secureStore;
  try {
    secureStore = require("expo-secure-store");
  } catch (error) {
    if (__DEV__) {
      console.error("Could not load Expo SecureStore.", error);
    }
    const errorMessage =
      typeof error?.message === "string" ? error.message : "";
    throw new Error(
      errorMessage.includes("Cannot find native module")
        ? REBUILD_MESSAGE
        : "Secure token storage is unavailable in this app build."
    );
  }

  if (
    typeof secureStore.getItemAsync !== "function" ||
    typeof secureStore.setItemAsync !== "function" ||
    typeof secureStore.deleteItemAsync !== "function" ||
    typeof secureStore.isAvailableAsync !== "function"
  ) {
    throw new Error(REBUILD_MESSAGE);
  }

  return secureStore;
}

function getStorageError(error, fallbackMessage) {
  if (__DEV__) {
    console.error("Expo SecureStore operation failed.", error);
  }
  const errorMessage =
    typeof error?.message === "string" ? error.message : "";
  if (errorMessage.includes("Cannot find native module")) {
    return new Error(REBUILD_MESSAGE);
  }
  return new Error(fallbackMessage);
}

async function authenticate(path, credentials) {
  const SecureStore = getSecureStore();
  try {
    if (!(await SecureStore.isAvailableAsync())) {
      throw new Error(REBUILD_MESSAGE);
    }
  } catch (error) {
    if (error instanceof Error && error.message === REBUILD_MESSAGE) {
      throw error;
    }
    throw getStorageError(
      error,
      "Secure token storage is unavailable in this app build. Rebuild and install the development app, then try again."
    );
  }

  const result = await apiRequest(path, { method: "POST", body: credentials });
  try {
    await SecureStore.setItemAsync(TOKEN_KEY, result.access_token);
  } catch (error) {
    throw getStorageError(
      error,
      "Sign-in succeeded, but this app could not securely save your session. Please try again after restarting the app."
    );
  }
  return result.user;
}

export function signIn({ identifier, password }) {
  return authenticate("/auth/login", { identifier, password });
}

export function registerAccount({ name, email, phone, password }) {
  return authenticate("/auth/register", { name, email, phone, password });
}

export async function getStoredToken() {
  const SecureStore = getSecureStore();
  try {
    return await SecureStore.getItemAsync(TOKEN_KEY);
  } catch (error) {
    throw getStorageError(
      error,
      "Could not read your saved sign-in securely. Restart the app and try again."
    );
  }
}

export function getProfile(token) {
  return apiRequest("/auth/me", { token });
}

export async function changePassword({ currentPassword, newPassword }) {
  const token = await getStoredToken();
  if (!token) throw new Error("Your session has expired. Please sign in again.");
  return apiRequest("/auth/change-password", {
    method: "POST",
    token,
    body: { current_password: currentPassword, new_password: newPassword },
  });
}

export function requestPasswordReset(email) {
  return apiRequest("/auth/password-reset/request", {
    method: "POST",
    body: { email },
  });
}

export function confirmPasswordReset({ token, newPassword }) {
  return apiRequest("/auth/password-reset/confirm", {
    method: "POST",
    body: { token, new_password: newPassword },
  });
}

export async function clearStoredToken() {
  const SecureStore = getSecureStore();
  try {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  } catch (error) {
    throw getStorageError(
      error,
      "Could not clear your saved sign-in securely. Please try again."
    );
  }
}

export async function clearLegacyEmergencyContactCache(user) {
  const userKey = user?.id ?? user?.email;
  if (!userKey) return;
  try {
    await AsyncStorage.removeItem(`EMERGENCY_CONTACTS:${userKey}`);
  } catch (error) {
    if (__DEV__) console.warn("Could not clear the legacy emergency contact cache.", error);
  }
}

export async function saveOfficerToken(token) {
  const SecureStore = getSecureStore();
  try {
    await SecureStore.setItemAsync(OFFICER_TOKEN_KEY, token);
  } catch (error) {
    throw getStorageError(
      error,
      "Officer sign-in succeeded, but the secure officer session could not be saved."
    );
  }
}

export async function getOfficerToken() {
  const SecureStore = getSecureStore();
  try {
    return await SecureStore.getItemAsync(OFFICER_TOKEN_KEY);
  } catch (error) {
    throw getStorageError(
      error,
      "Could not read the secure officer session. Please sign in again."
    );
  }
}

export async function clearOfficerToken() {
  const SecureStore = getSecureStore();
  try {
    await SecureStore.deleteItemAsync(OFFICER_TOKEN_KEY);
  } catch (error) {
    throw getStorageError(
      error,
      "Could not clear the secure officer session. Please try again."
    );
  }
}
