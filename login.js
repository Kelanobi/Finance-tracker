(() => {
  const GOOGLE_CLIENT_ID = (window.KELAN_CONFIG && window.KELAN_CONFIG.googleClientId) || "";
  const PLACEHOLDER_CLIENT_ID = "PASTE_YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com";

  const modeButtons = Array.from(document.querySelectorAll("[data-auth-mode]"));
  const forms = Array.from(document.querySelectorAll("[data-auth-form]"));
  const passwordToggles = Array.from(document.querySelectorAll("[data-toggle-password]"));
  const subtitle = document.querySelector("#authSubtitle");
  const googleStatus = document.querySelector("#googleStatus");
  const googleButton = document.querySelector("#googleButton");

  setMode(window.location.hash === "#signup" ? "signup" : "login");
  initGoogle();

  modeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const mode = button.dataset.authMode;
      history.replaceState(null, "", mode === "signup" ? "#signup" : "login.html");
      setMode(mode);
    });
  });

  forms.forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const email = String(data.get("email") || "").trim();
      const password = String(data.get("password") || "");
      const mode = form.dataset.authForm;

      if (!email.includes("@")) {
        showLoginStatus("Enter a valid email address.");
        return;
      }

      if (password.length < 6) {
        showLoginStatus("Password must be at least 6 characters.");
        return;
      }

      try {
        const session = mode === "signup"
          ? await window.KelanAuth.registerLocalAccount(email, password)
          : await window.KelanAuth.verifyLocalAccount(email, password);
        window.KelanAuth.setSession(session);
        window.location.href = "index.html";
      } catch (error) {
        showLoginStatus(error.message || "Could not sign in.");
      }
    });
  });

  passwordToggles.forEach((button) => {
    button.addEventListener("click", () => {
      const shell = button.closest(".input-shell");
      const input = shell ? shell.querySelector("input") : null;
      const icon = button.querySelector(".material-symbols-outlined");
      if (!input) return;

      const isVisible = input.type === "text";
      input.type = isVisible ? "password" : "text";
      button.setAttribute("aria-label", isVisible ? "Show password" : "Hide password");
      if (icon) icon.textContent = isVisible ? "visibility" : "visibility_off";
      input.focus();
    });
  });

  const forgotButton = document.querySelector("[data-forgot-password]");
  if (forgotButton) {
    forgotButton.addEventListener("click", () => {
      showLoginStatus("Password reset email support can be connected when backend auth is added.");
    });
  }

  function setMode(mode) {
    modeButtons.forEach((button) => {
      button.classList.toggle("active", button.dataset.authMode === mode);
    });
    forms.forEach((form) => {
      form.hidden = form.dataset.authForm !== mode;
    });
    subtitle.textContent = mode === "signup"
      ? "Create your secure financial gateway"
      : "Sign in to your personal finance account";
  }

  function initGoogle() {
    if (!GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID === PLACEHOLDER_CLIENT_ID) {
      showLoginStatus("Add your Google OAuth Client ID in config.js to enable live Google sign-in.");
      return;
    }

    waitForGoogle(() => {
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleGoogleCredential,
        ux_mode: "popup"
      });

      window.google.accounts.id.renderButton(googleButton, {
        theme: "outline",
        size: "large",
        type: "standard",
        shape: "pill",
        text: "continue_with",
        logo_alignment: "left",
        width: Math.min(330, googleButton.clientWidth || 330)
      });
    });
  }

  function waitForGoogle(callback, attempts = 0) {
    if (window.google && window.google.accounts && window.google.accounts.id) {
      callback();
      return;
    }

    if (attempts > 80) {
      showLoginStatus("Google sign-in could not load. Check your connection and try again.");
      return;
    }

    window.setTimeout(() => waitForGoogle(callback, attempts + 1), 100);
  }

  function handleGoogleCredential(response) {
    try {
      const session = window.KelanAuth.createGoogleSession(response.credential);
      window.KelanAuth.setSession(session);
      window.location.href = "index.html";
    } catch (error) {
      showLoginStatus(error.message || "Google sign-in failed.");
    }
  }

  function showLoginStatus(message) {
    googleStatus.textContent = message;
  }
})();
