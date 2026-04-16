(() => {
  const SESSION_KEY = "kelan-auth-session-v1";
  const LOCAL_ACCOUNTS_KEY = "kelan-local-accounts-v1";
  const BIOMETRIC_KEY = "kelan-biometric-accounts-v1";

  function normalizeEmail(email) {
    return String(email || "").trim().toLowerCase();
  }

  function accountIdForEmail(email) {
    const normalizedEmail = normalizeEmail(email);
    return normalizedEmail ? `account:${normalizedEmail}` : "";
  }

  function uniqueValues(values) {
    return Array.from(new Set(values.filter(Boolean)));
  }

  function normalizeSession(session) {
    if (!session || typeof session !== "object") return null;

    const normalizedEmail = normalizeEmail(session.email);
    const canonicalId = accountIdForEmail(normalizedEmail);
    const legacyIds = Array.isArray(session.legacyIds) ? session.legacyIds : [];
    const nextSession = {
      ...session,
      email: normalizedEmail || session.email || ""
    };

    if (canonicalId) {
      nextSession.id = canonicalId;
      nextSession.legacyIds = uniqueValues([
        ...legacyIds,
        session.id !== canonicalId ? session.id : "",
        `email:${normalizedEmail}`
      ]);
    }

    return nextSession;
  }

  function getSession() {
    try {
      return normalizeSession(JSON.parse(localStorage.getItem(SESSION_KEY) || "null"));
    } catch (error) {
      return null;
    }
  }

  function setSession(session) {
    const normalized = normalizeSession({
      ...session,
      signedInAt: new Date().toISOString()
    });
    localStorage.setItem(SESSION_KEY, JSON.stringify(normalized));
    return normalized;
  }

  function clearSession() {
    localStorage.removeItem(SESSION_KEY);
    if (window.google && window.google.accounts && window.google.accounts.id) {
      window.google.accounts.id.disableAutoSelect();
    }
  }

  function createLocalSession(email, name = "") {
    const normalizedEmail = normalizeEmail(email);
    return {
      id: accountIdForEmail(normalizedEmail),
      legacyIds: [`email:${normalizedEmail}`],
      provider: "email",
      email: normalizedEmail,
      name: name || normalizedEmail.split("@")[0] || "Kelan User"
    };
  }

  async function hashPassword(password) {
    const bytes = new TextEncoder().encode(String(password || ""));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function getLocalAccounts() {
    try {
      return JSON.parse(localStorage.getItem(LOCAL_ACCOUNTS_KEY) || "{}");
    } catch (error) {
      return {};
    }
  }

  function saveLocalAccounts(accounts) {
    localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(accounts));
  }

  async function registerLocalAccount(email, password) {
    const normalizedEmail = normalizeEmail(email);
    const accounts = getLocalAccounts();

    if (accounts[normalizedEmail]) {
      throw new Error("An account already exists for that email. Sign in instead.");
    }

    accounts[normalizedEmail] = {
      email: normalizedEmail,
      name: normalizedEmail.split("@")[0],
      passwordHash: await hashPassword(password),
      createdAt: new Date().toISOString()
    };
    saveLocalAccounts(accounts);
    return createLocalSession(normalizedEmail, accounts[normalizedEmail].name);
  }

  async function verifyLocalAccount(email, password) {
    const normalizedEmail = normalizeEmail(email);
    const account = getLocalAccounts()[normalizedEmail];

    if (!account) {
      throw new Error("No manual password is set for this email yet. Use Google sign-in, or create a Kelan password with the same email.");
    }

    const passwordHash = await hashPassword(password);
    if (passwordHash !== account.passwordHash) {
      throw new Error("Incorrect password.");
    }

    return createLocalSession(normalizedEmail, account.name);
  }

  function createGoogleSession(credential) {
    const profile = decodeJwtPayload(credential);
    if (!profile || !profile.sub) {
      throw new Error("Google did not return a usable profile.");
    }

    return {
      id: accountIdForEmail(profile.email) || `google:${profile.sub}`,
      legacyIds: [`google:${profile.sub}`],
      provider: "google",
      sub: profile.sub,
      googleSub: profile.sub,
      email: normalizeEmail(profile.email),
      name: profile.name || profile.given_name || "Google User",
      picture: profile.picture || "",
      credential
    };
  }

  function getBiometricAccounts() {
    try {
      return JSON.parse(localStorage.getItem(BIOMETRIC_KEY) || "{}");
    } catch (error) {
      return {};
    }
  }

  function saveBiometricAccounts(accounts) {
    localStorage.setItem(BIOMETRIC_KEY, JSON.stringify(accounts));
  }

  async function isBiometricAvailable() {
    return Boolean(
      window.PublicKeyCredential &&
      navigator.credentials &&
      await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
    );
  }

  async function registerBiometricCredential(email) {
    const normalizedEmail = normalizeEmail(email);
    const account = getLocalAccounts()[normalizedEmail];
    if (!account) {
      throw new Error("Create a Kelan account before setting up Windows Hello.");
    }
    if (!(await isBiometricAvailable())) {
      throw new Error("Windows Hello is not available on this device.");
    }

    const credential = await navigator.credentials.create({
      publicKey: {
        challenge: randomBytes(32),
        rp: { name: "Kelan Finance" },
        user: {
          id: new TextEncoder().encode(normalizedEmail),
          name: normalizedEmail,
          displayName: account.name || normalizedEmail
        },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 }
        ],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          residentKey: "preferred",
          userVerification: "required"
        },
        timeout: 60000,
        attestation: "none"
      }
    });

    const accounts = getBiometricAccounts();
    accounts[normalizedEmail] = {
      email: normalizedEmail,
      name: account.name || normalizedEmail.split("@")[0],
      credentialId: bufferToBase64Url(credential.rawId),
      createdAt: new Date().toISOString()
    };
    saveBiometricAccounts(accounts);
    return createLocalSession(normalizedEmail, accounts[normalizedEmail].name);
  }

  async function verifyBiometricCredential(email) {
    const normalizedEmail = normalizeEmail(email);
    const biometricAccount = getBiometricAccounts()[normalizedEmail];
    if (!biometricAccount) {
      throw new Error("Windows Hello is not set up for this email yet.");
    }
    if (!(await isBiometricAvailable())) {
      throw new Error("Windows Hello is not available on this device.");
    }

    await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32),
        allowCredentials: [{
          type: "public-key",
          id: base64UrlToBuffer(biometricAccount.credentialId)
        }],
        userVerification: "required",
        timeout: 60000
      }
    });

    return createLocalSession(normalizedEmail, biometricAccount.name);
  }

  function getAccountStorageKey(baseKey) {
    const session = getSession();
    if (!session || !session.id) return `${baseKey}:guest`;

    const storageKey = `${baseKey}:${session.id}`;
    if (!localStorage.getItem(storageKey) && Array.isArray(session.legacyIds)) {
      const legacyKey = session.legacyIds
        .map((legacyId) => `${baseKey}:${legacyId}`)
        .find((candidateKey) => localStorage.getItem(candidateKey));

      if (legacyKey) {
        localStorage.setItem(storageKey, localStorage.getItem(legacyKey));
      }
    }

    return storageKey;
  }

  function randomBytes(length) {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return bytes;
  }

  function bufferToBase64Url(buffer) {
    return btoa(String.fromCharCode(...new Uint8Array(buffer)))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  }

  function base64UrlToBuffer(value) {
    const base64 = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }

  function decodeJwtPayload(jwt) {
    const parts = String(jwt || "").split(".");
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const json = decodeURIComponent(
      Array.from(atob(padded), (char) => `%${char.charCodeAt(0).toString(16).padStart(2, "0")}`).join("")
    );
    return JSON.parse(json);
  }

  window.KelanAuth = {
    clearSession,
    createGoogleSession,
    createLocalSession,
    getAccountStorageKey,
    getSession,
    isBiometricAvailable,
    registerBiometricCredential,
    registerLocalAccount,
    setSession,
    verifyBiometricCredential,
    verifyLocalAccount
  };
})();
