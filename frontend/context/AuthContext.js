import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  clearLegacyEmergencyContactCache,
  clearStoredToken,
  getProfile,
  getStoredToken,
  registerAccount,
  signIn as signInRequest,
} from "../services/auth";
import { closeActiveUsageSession } from "../services/safety";

const AuthContext = createContext(null);
const SESSION_RESTORE_TIMEOUT_MS = 15000;

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionError, setSessionError] = useState("");
  const [authNotice, setAuthNotice] = useState("");

  const restoreSession = useCallback(async (isActive = () => true) => {
    if (isActive()) {
      setIsLoading(true);
      setSessionError("");
    }

    let timeoutId;
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(
        () =>
          reject(
            new Error(
              "Checking your saved sign-in took too long. Retry or log in to continue."
            )
          ),
        SESSION_RESTORE_TIMEOUT_MS
      );
    });

    try {
      const token = await Promise.race([getStoredToken(), timeout]);
      if (!token) {
        if (isActive()) {
          setUser(null);
        }
        return;
      }

      const profile = await Promise.race([getProfile(token), timeout]);
      if (isActive()) {
        setUser(profile);
      }
    } catch (error) {
      if (!isActive()) {
        return;
      }

      const errorMessage =
        typeof error?.message === "string" ? error.message : "";
      let restoreError =
        errorMessage ||
        "Could not restore your saved sign-in. Please try again.";
      const isUnauthorized =
        errorMessage === "A valid access token is required." ||
        /\bHTTP 401\b/.test(errorMessage);

      // apiRequest prefixes backend details with the HTTP status. Treat both
      // response forms as a stale saved session and return to signed-out state.
      if (isUnauthorized) {
        try {
          await Promise.race([clearStoredToken(), timeout]);
          restoreError = "";
        } catch (clearError) {
          restoreError =
            (typeof clearError?.message === "string" &&
              clearError.message) ||
            "Could not clear the expired saved session.";
        }
      } else if (__DEV__ && !isUnauthorized) {
        console.error(
          "Could not restore the saved authentication session.",
          error
        );
      }

      if (isActive()) {
        setUser(null);
        setSessionError(restoreError);
      }
    } finally {
      clearTimeout(timeoutId);
      if (isActive()) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    restoreSession(() => active);
    return () => {
      active = false;
    };
  }, [restoreSession]);

  const value = useMemo(
    () => ({
      user,
      isLoading,
      sessionError,
      authNotice,
      clearSessionError: () => setSessionError(""),
      retrySessionRestore: () => restoreSession(),
      clearAuthNotice: () => setAuthNotice(""),
      signIn: async (credentials) => {
        const account = await signInRequest(credentials);
        setSessionError("");
        setAuthNotice(`Welcome back, ${account.name}.`);
        setUser(account);
      },
      register: async (details) => {
        const account = await registerAccount(details);
        setSessionError("");
        setAuthNotice(`Account created successfully. Welcome, ${account.name}.`);
        setUser(account);
      },
      signOut: async () => {
        const signedOutUser = user;
        try {
          await closeActiveUsageSession();
        } catch (error) {
          if (__DEV__) console.warn("Could not record the final foreground usage interval.", error?.message);
        }
        setAuthNotice("");
        setUser(null);
        await Promise.all([
          clearStoredToken(),
          clearLegacyEmergencyContactCache(signedOutUser),
        ]);
      },
    }),
    [authNotice, isLoading, restoreSession, sessionError, user]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return context;
}
