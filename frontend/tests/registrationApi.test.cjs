const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const babel = require("@babel/core");

function loadModule(relativePath, globals = {}, requireOverrides = {}) {
  const filename = path.resolve(__dirname, "..", relativePath);
  const { code } = babel.transformFileSync(filename, {
    plugins: [require.resolve("@babel/plugin-transform-modules-commonjs")],
  });
  const loadedModule = { exports: {} };
  const nodeRequire = createRequire(filename);
  vm.runInNewContext(
    code,
    {
      exports: loadedModule.exports,
      module: loadedModule,
      require: (specifier) =>
        Object.prototype.hasOwnProperty.call(requireOverrides, specifier)
          ? requireOverrides[specifier]
          : nodeRequire(specifier),
      process: { env: { EXPO_PUBLIC_API_URL: "https://api.example.test" } },
      __DEV__: false,
      setTimeout,
      clearTimeout,
      ...globals,
    },
    { filename }
  );
  return loadedModule.exports;
}

function loadApi({ status = 201, data = {}, fetchError } = {}) {
  const requests = [];
  const api = loadModule("services/api.js", {
    AbortController,
    TypeError,
    fetch: async (url, options) => {
      requests.push({ url, ...options });
      if (fetchError) {
        throw fetchError;
      }
      return {
        ok: status >= 200 && status < 300,
        status,
        async json() {
          return data;
        },
      };
    },
  });
  return { api, requests };
}

test("registration request succeeds and sends the expected credentials", async () => {
  const { api, requests } = loadApi({
    data: {
      access_token: "test-token",
      user: { id: 1, name: "Test User" },
    },
  });
  const credentials = {
    name: "Test User",
    email: "user@example.test",
    phone: null,
    password: "NotLoggedOrPersisted9!",
  };
  const storedTokens = [];
  const secureStore = {
    async getItemAsync() {
      return null;
    },
    async setItemAsync(key, value) {
      storedTokens.push([key, value]);
    },
    async deleteItemAsync() {},
    async isAvailableAsync() {
      return true;
    },
  };
  const auth = loadModule(
    "services/auth.js",
    {},
    {
      "./api": api,
      "@react-native-async-storage/async-storage": {},
      "expo-secure-store": secureStore,
    }
  );

  const user = await auth.registerAccount(credentials);

  assert.deepEqual(JSON.parse(JSON.stringify(user)), { id: 1, name: "Test User" });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://api.example.test/auth/register");
  assert.deepEqual(JSON.parse(requests[0].body), credentials);
  assert.deepEqual(storedTokens, [["safesteps_access_token", "test-token"]]);
});

test("duplicate email or phone responses show the backend message", async () => {
  const { api } = loadApi({
    status: 409,
    data: { detail: "An account with that email address or phone number already exists." },
  });

  await assert.rejects(
    api.apiRequest("/auth/register", { method: "POST", body: {} }),
    /An account with that email address or phone number already exists\./
  );
});

test("server-side validation details are preserved", async () => {
  const { api } = loadApi({
    status: 422,
    data: { detail: [{ msg: "Password must contain one special character." }] },
  });

  await assert.rejects(
    api.apiRequest("/auth/register", { method: "POST", body: {} }),
    /Password must contain one special character\./
  );
});

test("backend connection failures show a useful message", async () => {
  const { api } = loadApi({ fetchError: new TypeError("Network request failed") });

  await assert.rejects(
    api.apiRequest("/auth/register", { method: "POST", body: {} }),
    /Could not reach the backend\. Check its address, network access, and firewall\./
  );
});

test("native Android fetch connection errors show a useful message", async () => {
  const { api } = loadApi({
    fetchError: new Error(
      "fetch failed: java.net.ConnectException: Failed to connect to /127.0.0.1:8000"
    ),
  });

  await assert.rejects(
    api.apiRequest("/auth/login", { method: "POST", body: {} }),
    /Could not reach the backend\. Check its address, network access, and firewall\./
  );
});

test("invalid email, phone, and password remain invalid", () => {
  const validation = loadModule("services/validation.js");

  assert.equal(validation.isValidEmail("not-an-email"), false);
  assert.equal(validation.isValidIndianMobile("12345"), false);
  assert.match(
    validation.getPasswordValidationMessage("weak"),
    /at least 8 characters/
  );
  assert.equal(validation.isValidEmail("user@example.test"), true);
  assert.equal(validation.isValidIndianMobile("9876543210"), true);
  assert.equal(validation.isValidIndianMobile("+91 98765-43210"), true);
  assert.equal(validation.normalizeIndianMobile("+91 98765-43210"), "+919876543210");
});
