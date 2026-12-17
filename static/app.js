// Shared helpers. Every page of the clinic app loads this file first.
// The frontend only shows data and sends requests. All rules
// (who can cancel, who is late, who may see what) are enforced by main.py.

const TOKEN_KEY = "clinicqueue_token";

function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch (e) {
    return null;
  }
}

function setToken(token) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch (e) {
    /* storage blocked: the person simply has to log in again next time */
  }
}

function clearToken() {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch (e) {
    /* nothing to clear */
  }
}

// Turn whatever the server sent back into a sentence a person can read.
function errorMessage(data, status) {
  if (data && typeof data.detail === "string") {
    return data.detail;
  }
  if (data && Array.isArray(data.detail)) {
    return "Please check the details you entered.";
  }
  return "Something went wrong (" + status + ").";
}

// One function for every call to the backend.
// It adds the login token, sends JSON, and throws a readable error.
async function api(path, options) {
  options = options || {};
  const headers = Object.assign({ "Content-Type": "application/json" }, options.headers);
  const token = getToken();
  if (token) {
    headers.Authorization = "Bearer " + token;
  }

  const response = await fetch(path, Object.assign({}, options, { headers: headers }));

  let data = null;
  try {
    data = await response.json();
  } catch (e) {
    /* some responses have no body */
  }

  if (!response.ok) {
    let text = errorMessage(data, response.status);
    // FastAPI's own "Not Found" means the address doesn't exist in main.py at all.
    if (response.status === 404 && data && data.detail === "Not Found") {
      text = "The server has no " + path + " address. Check that main.py contains it.";
    }
    const error = new Error(text);
    error.status = response.status;
    throw error;
  }
  return data;
}

// Build an element and set its text safely (textContent never runs typed text as code).
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined && text !== null) {
    node.textContent = text;
  }
  return node;
}

function pad(number) {
  return String(number).padStart(2, "0");
}

// Fallback formatter for older API responses; new responses include `token`.
function clinicToken(doctorId, slot) {
  const doctor = Number(doctorId);
  const letter = doctor >= 1 && doctor <= 26
    ? String.fromCharCode(64 + doctor)
    : "Q";
  const parts = String(slot).split(":").map(Number);
  const number = Math.floor(((parts[0] - 10) * 60 + parts[1]) / 15) + 1;
  return letter + "-" + String(number).padStart(2, "0");
}

// Today's date as YYYY-MM-DD in the visitor's own time zone.
function todayString() {
  const now = new Date();
  return now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate());
}

// "2026-12-16" -> "Wed, 16 Dec"
function formatDate(value) {
  const parts = value.split("-").map(Number);
  return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

// "14:15" -> "2:15 PM"
function formatTime(value) {
  const parts = value.split(":").map(Number);
  const suffix = parts[0] >= 12 ? "PM" : "AM";
  const hour = parts[0] % 12 === 0 ? 12 : parts[0] % 12;
  return hour + ":" + pad(parts[1]) + " " + suffix;
}
