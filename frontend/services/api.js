export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL || "").replace(/\/+$/, "");

export async function apiRequest(
  path,
  { method = "GET", body, token, timeoutMs = 10000 } = {}
) {
  if (!API_BASE_URL) {
    throw new Error(
      "Set EXPO_PUBLIC_API_URL in frontend/.env to the address of your backend."
    );
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const headers = { Accept: "application/json" };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = data?.detail;
      const message = Array.isArray(detail)
        ? detail.map((item) => item.msg).join(" ")
        : detail;
      throw new Error(
        typeof message === "string"
          ? `HTTP ${response.status}: ${message}`
          : `Backend returned HTTP ${response.status}.`
      );
    }
    return data;
  } catch (error) {
    const errorMessage = typeof error?.message === "string" ? error.message : "";
    if (
      error?.name === "AbortError" ||
      controller.signal.aborted ||
      errorMessage.includes("Fetch request has been canceled") ||
      /SocketTimeoutException/i.test(errorMessage)
    ) {
      throw new Error(
        `The request timed out after ${Math.ceil(timeoutMs / 1000)} seconds. Check that the backend is reachable and try again.`
      );
    }
    if (
      error instanceof TypeError ||
      /fetch failed|ConnectException|Failed to connect to|Network request failed|UnknownHostException|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH/i.test(
        errorMessage
      )
    ) {
      if (__DEV__) {
        console.error("API request failed.", error);
      }
      throw new Error(
        "Could not reach the backend. Check its address, network access, and firewall."
      );
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function apiXhrRequest(url, options = {}) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(options.method || "GET", url);
    request.timeout = options.timeout || 120000;
    Object.entries(options.headers || {}).forEach(([name, value]) => {
      request.setRequestHeader(name, value);
    });

    const signal = options.signal;
    const abort = () => request.abort();
    if (signal) {
      if (signal.aborted) {
        reject(new Error("Evidence upload was cancelled."));
        return;
      }
      signal.addEventListener("abort", abort, { once: true });
    }
    const cleanup = () => {
      if (signal) signal.removeEventListener("abort", abort);
    };
    request.onload = () => {
      cleanup();
      const responseText = request.responseText;
      resolve({
        ok: request.status >= 200 && request.status < 300,
        status: request.status,
        async json() {
          if (!responseText) return null;
          try {
            return JSON.parse(responseText);
          } catch {
            return null;
          }
        },
      });
    };
    request.onerror = () => {
      cleanup();
      reject(new Error("Could not reach the backend to upload SOS evidence."));
    };
    request.ontimeout = () => {
      cleanup();
      reject(
        new Error("Evidence upload timed out. The SOS alert remains recorded.")
      );
    };
    if (typeof options.onUploadProgress === "function" && request.upload) {
      request.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          options.onUploadProgress(
            Math.min(100, Math.round((event.loaded / event.total) * 100))
          );
        }
      };
    }
    request.onabort = () => {
      cleanup();
      const error = new Error("Evidence upload was cancelled.");
      error.name = "AbortError";
      reject(error);
    };

    try {
      request.send(options.body);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export function checkApiHealth() {
  return apiRequest("/health");
}
