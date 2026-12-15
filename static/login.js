// Behaviour of the login / create-account page.
(function () {
  const authPanel = document.getElementById("auth-panel");
  const signedIn = document.getElementById("signed-in");
  const roleText = document.getElementById("role-text");
  const form = document.getElementById("auth-form");
  const tabs = document.querySelectorAll(".tabs [role='tab']");
  const nameField = document.getElementById("name-field");
  const nameInput = document.getElementById("name");
  const emailInput = document.getElementById("email");
  const passwordInput = document.getElementById("password");
  const passwordHint = document.getElementById("password-hint");
  const toggleButton = document.getElementById("toggle-password");
  const message = document.getElementById("message");
  const submitButton = document.getElementById("submit");
  const logoutButton = document.getElementById("logout");

  let mode = "login"; // "login" or "register"

  function submitLabel() {
    return mode === "register" ? "Create account" : "Log in";
  }

  function showMessage(text) {
    message.textContent = text; // textContent, never innerHTML, so typed text can't run as code
    message.hidden = false;
  }

  function clearMessage() {
    message.textContent = "";
    message.hidden = true;
  }

  function setMode(next) {
    mode = next;
    const isRegister = mode === "register";

    tabs.forEach(function (tab) {
      tab.setAttribute("aria-selected", String(tab.dataset.mode === mode));
    });

    nameField.hidden = !isRegister;
    nameInput.required = isRegister;
    passwordHint.hidden = !isRegister;
    passwordInput.minLength = isRegister ? 8 : 0;
    passwordInput.autocomplete = isRegister ? "new-password" : "current-password";
    submitButton.textContent = submitLabel();
    clearMessage();
  }

  function setBusy(busy) {
    submitButton.disabled = busy;
    submitButton.textContent = busy ? "Please wait…" : submitLabel();
  }

  async function showSignedIn() {
    const me = await api("/me");
    const pages = { patient: "patient.html", receptionist: "reception.html", doctor: "doctor.html" };
    if (pages[me.role]) {
      window.location.href = pages[me.role];
      return;
    }
    roleText.textContent = "You are signed in as a " + me.role + ".";
    authPanel.hidden = true;
    signedIn.hidden = false;
  }

  tabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      setMode(tab.dataset.mode);
    });
  });

  toggleButton.addEventListener("click", function () {
    const showing = passwordInput.type === "text";
    passwordInput.type = showing ? "password" : "text";
    toggleButton.textContent = showing ? "Show" : "Hide";
    toggleButton.setAttribute("aria-pressed", String(!showing));
  });

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    clearMessage();
    setBusy(true);

    const email = emailInput.value.trim();
    const password = passwordInput.value;

    try {
      if (mode === "register") {
        await api("/register", {
          method: "POST",
          body: JSON.stringify({ name: nameInput.value.trim(), email: email, password: password }),
        });
      }
      const result = await api("/login", {
        method: "POST",
        body: JSON.stringify({ email: email, password: password }),
      });
      setToken(result.token);
      await showSignedIn();
    } catch (error) {
      if (error.status) {
        showMessage(error.message);
      } else {
        showMessage("Can't reach the server. Is it running?");
      }
    } finally {
      setBusy(false);
    }
  });

  logoutButton.addEventListener("click", function () {
    clearToken();
    signedIn.hidden = true;
    authPanel.hidden = false;
    form.reset();
    setMode("login");
  });

  // If this browser already has a token, check it and skip the form.
  async function init() {
    if (!getToken()) {
      return;
    }
    try {
      await showSignedIn();
    } catch (error) {
      if (error.status === 401) {
        clearToken(); // expired or invalid: start fresh
      }
    }
  }

  setMode("login");
  init();
})();