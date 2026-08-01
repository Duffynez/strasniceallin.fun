"use strict";

if (window.location.protocol === "http:" && window.location.hostname !== "localhost") {
  window.location.replace(`https://${window.location.host}${window.location.pathname}${window.location.search}${window.location.hash}`);
}

const protectedPayload = {
  version: 1,
  iterations: 310000,
  salt: "DW7ECfS83xyrnwhVOf2qIQ==",
  iv: "Exmg0xhaEqzM0p+L",
  ciphertext: "YHOktXSXvp6J6qRdT5DpxnttOUON8MLWo13q6aZ/M0DL2/ZySVKaT3nX8FtdujvJIJAkiMONdiCF9qhCEEWE8DxjrABnk+ojs2CjKVo9jO2qMwY006sA8u+ojPLzuaKGkIYJErEYTk+yK5PpkiaWukOhY7NNr2OvgGOWW5+QD0pChBgCxs0Nd/PG4d/Opqs14f2LyMnft3stxTrFk8PX1XKt7QC8eDaU18l/FIQ9sH+9OETEkI7kXkNtENipY72vlOo3uVWiNjR9jEc7owqwu92CSxFHRNMJaZ6zf38V8wpgVwSbE3M1GVtMunIvwg9DnjtPMqm0Br7P77CJwyxEzz6Jq7/ztg==",
};

const views = Array.from(document.querySelectorAll("[data-view]"));
const viewButtons = Array.from(document.querySelectorAll("[data-view-target]"));
const navButtons = Array.from(document.querySelectorAll(".nav-button"));
const unlockPanel = document.querySelector("#unlock-panel");
const eventPanel = document.querySelector("#event-panel");
const unlockForm = document.querySelector("#unlock-form");
const passwordInput = document.querySelector("#password");
const unlockButton = document.querySelector("#unlock-button");
const showPassword = document.querySelector("#show-password");
const formMessage = document.querySelector("#form-message");
const lockButton = document.querySelector("#lock-button");

function normalizeView(value) {
  return views.some((view) => view.dataset.view === value) ? value : "domu";
}

function showView(requestedView, updateHash = true) {
  const nextView = normalizeView(requestedView);

  for (const view of views) {
    const isActive = view.dataset.view === nextView;
    view.hidden = !isActive;
    view.classList.toggle("is-active", isActive);
  }

  for (const button of navButtons) {
    const isActive = button.dataset.viewTarget === nextView;
    button.classList.toggle("is-active", isActive);
    if (isActive) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  }

  if (updateHash) {
    history.replaceState(null, "", `#${nextView}`);
  }

  window.scrollTo({ top: 0, behavior: "smooth" });

  if (nextView === "hra" && !eventPanel.hidden) {
    lockButton.focus({ preventScroll: true });
  } else if (nextView === "hra") {
    passwordInput.focus({ preventScroll: true });
  }
}

function base64ToBytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function decryptPayload(password) {
  if (!window.crypto?.subtle) {
    throw new Error("secure-context-required");
  }

  const encoder = new TextEncoder();
  const sourceKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: base64ToBytes(protectedPayload.salt),
      iterations: protectedPayload.iterations,
      hash: "SHA-256",
    },
    sourceKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(protectedPayload.iv) },
    key,
    base64ToBytes(protectedPayload.ciphertext),
  );

  return JSON.parse(new TextDecoder().decode(plaintext));
}

function initials(name) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toLocaleUpperCase("cs"))
    .join("");
}

function playerCountLabel(count) {
  if (count === 1) return "1 hráč";
  if (count >= 2 && count <= 4) return `${count} hráči`;
  return `${count} hráčů`;
}

function renderEvent(data) {
  document.querySelector("#event-date").textContent = data.date;
  document.querySelector("#event-time").textContent = data.time;
  document.querySelector("#event-address").textContent = data.address;
  document.querySelector("#event-note").textContent = data.note;
  document.querySelector("#players-count").textContent = playerCountLabel(data.players.length);

  const playersList = document.querySelector("#players-list");
  playersList.replaceChildren();

  for (const player of data.players) {
    const item = document.createElement("li");
    const avatar = document.createElement("span");
    const name = document.createElement("span");
    const status = document.createElement("span");

    avatar.className = "player-avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = initials(player.nickname);
    name.className = "player-name";
    name.textContent = player.nickname;
    status.className = "player-status";
    status.textContent = player.status;
    item.append(avatar, name, status);
    playersList.append(item);
  }
}

function lockEvent() {
  eventPanel.hidden = true;
  unlockPanel.hidden = false;
  unlockForm.reset();
  passwordInput.type = "password";
  formMessage.textContent = "";
  document.querySelector("#event-date").textContent = "";
  document.querySelector("#event-time").textContent = "";
  document.querySelector("#event-address").textContent = "";
  document.querySelector("#event-note").textContent = "";
  document.querySelector("#players-list").replaceChildren();
  passwordInput.focus();
}

for (const button of viewButtons) {
  button.addEventListener("click", () => showView(button.dataset.viewTarget));
}

window.addEventListener("hashchange", () => {
  showView(window.location.hash.slice(1), false);
});

showPassword.addEventListener("change", () => {
  passwordInput.type = showPassword.checked ? "text" : "password";
});

unlockForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  formMessage.textContent = "";

  if (!passwordInput.value) {
    formMessage.textContent = "Zadej heslo.";
    passwordInput.focus();
    return;
  }

  unlockButton.disabled = true;
  unlockButton.textContent = "Ověřuji…";

  try {
    const data = await decryptPayload(passwordInput.value);
    renderEvent(data);
    passwordInput.value = "";
    showPassword.checked = false;
    passwordInput.type = "password";
    unlockPanel.hidden = true;
    eventPanel.hidden = false;
    lockButton.focus();
  } catch (error) {
    formMessage.textContent = error.message === "secure-context-required"
      ? "Odemknutí funguje pouze přes zabezpečené HTTPS."
      : "Heslo nesedí. Zkus to ještě jednou.";
    passwordInput.select();
  } finally {
    unlockButton.disabled = false;
    unlockButton.textContent = "Odemknout";
  }
});

lockButton.addEventListener("click", lockEvent);

showView(window.location.hash.slice(1), false);
