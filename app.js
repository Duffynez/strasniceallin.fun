"use strict";

import { api } from "./api.js";

const defaultContent = {
  brand: { name: "Strašnice All In" },
  rules: {
    intro: "Stručný společný základ, aby se uprostřed hry nemuselo hledat, co vlastně platí.",
    etiquette: [
      { title: "Jednej až na řadě", body: "Karty i sázky nech před sebou, dokud akce nedojde k tobě." },
      { title: "Žetony musí být vidět", body: "Vyšší hodnoty neschovávej za malé." },
      { title: "Jedna jasná akce", body: "Řekni nahlas raise a částku, nebo ji vlož jedním pohybem." },
      { title: "Spornou handu zastav", body: "Než se zamíchá další rozdání, dohodneme výsledek." },
    ],
    houseCode: [
      { title: "Hra má přednost", body: "Sleduji dění u stolu, vím, kdy jsem na řadě, a zbytečně nezdržuji ostatní." },
      { title: "Zahrada není stadion", body: "Zejména večer se bavíme bez křiku a respektujeme sousedy i noční klid." },
      { title: "Křoví není toaleta", body: "Potřebu řeším výhradně na WC, které používám ohleduplně a nechávám po sobě v pořádku." },
      { title: "Cesta k lednici je týmová", body: "Když jdu pro pivo, zeptám se ostatních, jestli jim mám také něco přinést." },
      { title: "Johnyho pořádek se respektuje", body: "Když je uklizeno, před cestou dovnitř a na toaletu se zouvám." },
      { title: "Pití zůstává mimo pokerový stůl", body: "Sklenice ani lahve nedržím nad stolem. Odkládací stolek si připravím z dřevěného špalku." },
      { title: "Uklízím i o krok navíc", body: "Při odchodu dám svůj nepořádek do pytle a vezmu s sebou i to, co zůstalo ležet kolem." },
      { title: "Odchod bez divadla", body: "Odcházím potichu, bez pokřikování a s ohledem na celý dům i okolí." },
      { title: "Třistametrové ochranné pásmo", body: "Případnou venkovní zastávku řeším nejdříve 300 metrů od domu; toaleta před odchodem je lepší volba." },
    ],
  },
  variants: {
    intro: "Výchozí je Texas. Jinou variantu si vždy potvrdíme před rozdáním.",
    items: [
      {
        name: "Texas Hold’em",
        label: "Výchozí hra",
        description: "Každý dostane dvě vlastní karty. Nejlepší kombinaci skládá z libovolné kombinace vlastních a pěti společných karet.",
        details: ["2 vlastní karty", "5 společných karet", "Hraje se nejlepší pětice"],
      },
      {
        name: "Omaha",
        label: "Akčnější",
        description: "Každý dostane čtyři vlastní karty. Výslednou kombinaci musí složit přesně ze dvou vlastních a přesně ze tří společných.",
        details: ["4 vlastní karty", "Přesně 2 vlastní", "Přesně 3 společné"],
      },
      {
        name: "Maverick",
        label: "Domácí režim",
        description: "Naše vlastní varianta. Přesná pravidla doplníme v ALL IN správě.",
        details: [],
      },
    ],
  },
};

const PLAYER_TOKEN_KEY = "sai_player_token";
const PLAYER_NICKNAME_KEY = "sai_player_nickname";
const VOTE_STORAGE_PREFIX = "sai_vote_";

const state = {
  content: structuredClone(defaultContent),
  playerCode: "",
  playerData: { polls: [], games: [] },
  adminData: null,
  adminLoading: false,
  calendarCursor: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
};

const views = Array.from(document.querySelectorAll("[data-view]"));
const viewButtons = Array.from(document.querySelectorAll("[data-view-target]"));
const navButtons = Array.from(document.querySelectorAll(".nav-button"));
const toast = document.querySelector("#toast");
let toastTimer;
let playerRefreshTimer;

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function normalizeContent(content = {}) {
  const rules = content.rules || {};
  const variants = content.variants || {};
  return {
    brand: { name: content.brand?.name ?? defaultContent.brand.name },
    rules: {
      intro: rules.intro ?? defaultContent.rules.intro,
      etiquette: Array.isArray(rules.etiquette) ? rules.etiquette : structuredClone(defaultContent.rules.etiquette),
      houseCode: Array.isArray(rules.houseCode) ? rules.houseCode : structuredClone(defaultContent.rules.houseCode),
    },
    variants: {
      intro: variants.intro ?? defaultContent.variants.intro,
      items: Array.isArray(variants.items) ? variants.items : structuredClone(defaultContent.variants.items),
    },
  };
}

function storageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Browser storage is only a convenience; database state remains authoritative.
  }
}

function playerToken() {
  let token = storageGet(PLAYER_TOKEN_KEY);
  if (!token) {
    token = crypto.randomUUID();
    storageSet(PLAYER_TOKEN_KEY, token);
  }
  return token;
}

function showToast(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 3200);
}

function setMessage(element, message, success = false) {
  element.textContent = message;
  element.classList.toggle("is-success", success);
}

function setButtonBusy(button, busy, busyText) {
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = busyText;
    button.disabled = true;
  } else {
    button.textContent = button.dataset.label || button.textContent;
    button.disabled = false;
  }
}

function normalizeView(value) {
  return views.some((view) => view.dataset.view === value) ? value : "domu";
}

function showView(requestedView, updateHash = true) {
  const nextView = normalizeView(requestedView);

  for (const view of views) {
    const active = view.dataset.view === nextView;
    view.hidden = !active;
    view.classList.toggle("is-active", active);
  }

  for (const button of navButtons) {
    const active = button.dataset.viewTarget === nextView;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }

  if (updateHash) history.replaceState(null, "", `#${nextView}`);
  window.scrollTo({ top: 0, behavior: "smooth" });

  if (nextView === "hry" && !state.playerCode) {
    document.querySelector("#player-code").focus({ preventScroll: true });
  }

  if (nextView === "allin") initializeAdminView();
}

for (const button of viewButtons) {
  button.addEventListener("click", () => showView(button.dataset.viewTarget));
}

window.addEventListener("hashchange", () => showView(window.location.hash.slice(1), false));

if (window.location.protocol === "http:" && window.location.hostname !== "localhost") {
  window.location.replace(`https://${window.location.host}${window.location.pathname}${window.location.search}${window.location.hash}`);
}

function renderPublicContent() {
  document.querySelectorAll("[data-brand-name]").forEach((element) => {
    element.textContent = state.content.brand.name;
  });
  document.title = `${state.content.brand.name} | Domácí poker`;
  document.querySelector("#rules-intro").textContent = state.content.rules.intro;
  document.querySelector("#variants-intro").textContent = state.content.variants.intro;

  const etiquetteList = document.querySelector("#etiquette-list");
  etiquetteList.replaceChildren();
  for (const item of state.content.rules.etiquette) {
    const article = createElement("article");
    article.append(
      createElement("h3", "", item.title),
      createElement("p", "", item.body),
    );
    etiquetteList.append(article);
  }

  const houseCodeList = document.querySelector("#house-code-list");
  houseCodeList.replaceChildren();
  state.content.rules.houseCode.forEach((item, index) => {
    const row = document.createElement("li");
    row.append(
      createElement("span", "", String(index + 1).padStart(2, "0")),
      createElement("strong", "", item.title),
      createElement("p", "", item.body),
    );
    houseCodeList.append(row);
  });

  const variantList = document.querySelector("#variant-list");
  variantList.replaceChildren();
  for (const item of state.content.variants.items) {
    const article = createElement("article", "variant-card");
    article.append(
      createElement("p", "variant-label", item.label),
      createElement("h2", "", item.name),
      createElement("p", "", item.description),
    );
    if (item.details?.length) {
      const details = createElement("ul", "detail-list");
      for (const detail of item.details) details.append(createElement("li", "", detail));
      article.append(details);
    }
    variantList.append(article);
  }
}

async function loadPublicContent() {
  try {
    const content = await api.loadPublicContent();
    if (content) state.content = normalizeContent(content);
  } catch {
    // The public facts remain available while the new database is being initialized.
  }
  renderPublicContent();
}

const playerGate = document.querySelector("#player-gate");
const playerApp = document.querySelector("#player-app");
const playerAccessForm = document.querySelector("#player-access-form");
const playerAccessMessage = document.querySelector("#player-access-message");
const nicknameInput = document.querySelector("#player-nickname");

nicknameInput.value = storageGet(PLAYER_NICKNAME_KEY) || "";
nicknameInput.addEventListener("input", () => storageSet(PLAYER_NICKNAME_KEY, nicknameInput.value.trim()));

function playerErrorMessage(error) {
  if (error.message === "invalid_access_code") return "Heslo nesedí.";
  if (error.message === "no_option_selected") return "Vyber alespoň jeden termín.";
  if (error.message === "poll_not_open") return "Tahle anketa už není otevřená.";
  if (error.message === "invalid_nickname") return "Přezdívka musí mít 1 až 40 znaků.";
  if (error.message === "participant_not_found") return "Tenhle záznam už někdo smazal.";
  return "Změnu se nepodařilo uložit. Zkus to za chvíli znovu.";
}

async function refreshPlayerData(showConfirmation = false) {
  if (!state.playerCode) return;
  state.playerData = await api.unlockPlayer(state.playerCode);
  renderPlayerData();
  if (showConfirmation) showToast("Seznamy jsou aktuální.");
}

function startPlayerRefresh() {
  clearInterval(playerRefreshTimer);
  playerRefreshTimer = setInterval(async () => {
    if (document.hidden || !state.playerCode || playerApp.contains(document.activeElement)) return;
    try {
      await refreshPlayerData();
    } catch {
      // Keep the current snapshot; the next refresh will try again.
    }
  }, 30_000);
}

playerAccessForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = playerAccessForm.querySelector("button[type='submit']");
  const accessCode = document.querySelector("#player-code").value;
  setMessage(playerAccessMessage, "");
  setButtonBusy(button, true, "Ověřuji…");

  try {
    state.playerData = await api.unlockPlayer(accessCode);
    state.playerCode = accessCode;
    document.querySelector("#player-code").value = "";
    playerGate.hidden = true;
    playerApp.hidden = false;
    renderPlayerData();
    startPlayerRefresh();
    nicknameInput.focus();
  } catch (error) {
    setMessage(playerAccessMessage, playerErrorMessage(error));
  } finally {
    setButtonBusy(button, false);
  }
});

document.querySelector("#player-lock-button").addEventListener("click", () => {
  clearInterval(playerRefreshTimer);
  state.playerCode = "";
  state.playerData = { polls: [], games: [] };
  playerApp.hidden = true;
  playerGate.hidden = false;
  setMessage(playerAccessMessage, "");
  document.querySelector("#player-code").focus();
});

document.querySelector("#player-refresh-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  setButtonBusy(button, true, "Obnovuji…");
  try {
    await refreshPlayerData(true);
  } catch (error) {
    showToast(playerErrorMessage(error));
  } finally {
    setButtonBusy(button, false);
  }
});

document.addEventListener("visibilitychange", async () => {
  if (document.hidden || !state.playerCode || playerApp.contains(document.activeElement)) return;
  try {
    await refreshPlayerData();
  } catch {
    // The visible snapshot remains usable while the connection recovers.
  }
});

for (const button of document.querySelectorAll("[data-player-tab]")) {
  button.addEventListener("click", () => {
    const tab = button.dataset.playerTab;
    document.querySelectorAll("[data-player-tab]").forEach((item) => {
      const active = item.dataset.playerTab === tab;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll("[data-player-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.playerPanel !== tab;
    });
  });
}

function parseStoredVote(pollId) {
  try {
    return JSON.parse(storageGet(`${VOTE_STORAGE_PREFIX}${pollId}`) || "[]");
  } catch {
    return [];
  }
}

const dateLong = new Intl.DateTimeFormat("cs-CZ", {
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});
const dateShort = new Intl.DateTimeFormat("cs-CZ", { day: "numeric", month: "numeric" });
const monthTitle = new Intl.DateTimeFormat("cs-CZ", { month: "long", year: "numeric" });
const timeOnly = new Intl.DateTimeFormat("cs-CZ", { hour: "2-digit", minute: "2-digit" });
const activityTime = new Intl.DateTimeFormat("cs-CZ", {
  day: "numeric",
  month: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function capitalize(value) {
  return value ? value.charAt(0).toLocaleUpperCase("cs") + value.slice(1) : value;
}

function participantTiming(participant) {
  const created = new Date(participant.created_at);
  const updated = new Date(participant.updated_at);
  if (Number.isNaN(created.getTime())) return "";
  const createdLabel = `Přihlášen ${activityTime.format(created)}`;
  if (Number.isNaN(updated.getTime()) || updated.getTime() <= created.getTime()) {
    return createdLabel;
  }
  return `${createdLabel} · změna ${activityTime.format(updated)}`;
}

function renderParticipantRow(participant, options = {}) {
  const row = createElement("div", "participant-row");
  const identity = createElement("div", "participant-identity");
  const name = createElement("strong", "", participant.nickname);
  identity.append(name);
  if (options.statusLabel) identity.append(createElement("span", "participant-status", options.statusLabel));
  const timing = participantTiming(participant);
  if (timing) identity.append(createElement("small", "", timing));

  const actions = createElement("div", "participant-actions");
  const edit = createElement("button", "participant-action", "Upravit");
  edit.type = "button";
  const remove = createElement("button", "participant-action is-danger", "Smazat");
  remove.type = "button";
  actions.append(edit, remove);
  row.append(identity, actions);

  edit.addEventListener("click", () => {
    const editor = createElement("div", "participant-editor");
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 40;
    input.value = participant.nickname;
    input.setAttribute("aria-label", "Přezdívka");
    const save = createElement("button", "participant-action is-save", "Uložit");
    save.type = "button";
    const cancel = createElement("button", "participant-action", "Zrušit");
    cancel.type = "button";
    editor.append(input, save, cancel);

    const restore = () => row.replaceChildren(identity, actions);
    const saveName = async () => {
      const nickname = input.value.trim();
      if (!nickname) {
        showToast("Přezdívka nesmí být prázdná.");
        input.focus();
        return;
      }
      setButtonBusy(save, true, "Ukládám…");
      try {
        await options.onRename(nickname);
      } catch (error) {
        showToast(playerErrorMessage(error));
        restore();
      }
    };

    save.addEventListener("click", saveName);
    cancel.addEventListener("click", restore);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        saveName();
      }
      if (event.key === "Escape") restore();
    });
    row.replaceChildren(editor);
    input.focus();
    input.select();
  });

  remove.addEventListener("click", async () => {
    const deleteContext = options.deleteContext || "z tohoto termínu";
    if (!window.confirm(`Smazat ${participant.nickname} ${deleteContext}?`)) return;
    setButtonBusy(remove, true, "Mažu…");
    try {
      await options.onDelete();
    } catch (error) {
      showToast(playerErrorMessage(error));
      setButtonBusy(remove, false);
    }
  });

  return row;
}

async function renamePollParticipant(poll, voter, nickname) {
  state.playerData = await api.managePollVoter(state.playerCode, poll.id, voter.id, nickname);
  renderPlayerData();
  showToast("Jméno je upravené.");
}

async function deletePollParticipant(poll, voter) {
  state.playerData = await api.managePollVoter(state.playerCode, poll.id, voter.id, voter.nickname, true);
  renderPlayerData();
  showToast("Jméno i jeho hlasy jsou smazané.");
}

async function renameGameParticipant(game, response, nickname) {
  state.playerData = await api.manageGameResponse(state.playerCode, game.id, response.id, nickname);
  renderPlayerData();
  showToast("Jméno je upravené.");
}

async function deleteGameParticipant(game, response) {
  state.playerData = await api.manageGameResponse(state.playerCode, game.id, response.id, response.nickname, true);
  renderPlayerData();
  showToast("Účast je smazaná.");
}

function renderPolls() {
  const list = document.querySelector("#polls-list");
  list.replaceChildren();

  if (!state.playerData.polls.length) {
    const empty = createElement("div", "empty-state");
    empty.append(
      createElement("strong", "", "Žádná otevřená anketa"),
      document.createTextNode("Až ALL IN vyhlásí termíny, objeví se tady."),
    );
    list.append(empty);
    return;
  }

  for (const poll of state.playerData.polls) {
    const card = createElement("article", "poll-card");
    const copy = createElement("div", "poll-copy");
    copy.append(
      createElement("p", "eyebrow", "Hlasování"),
      createElement("h2", "", poll.title),
    );
    if (poll.note) copy.append(createElement("p", "", poll.note));
    if (poll.closes_at) {
      copy.append(createElement("p", "", `Hlasování končí ${capitalize(dateLong.format(new Date(poll.closes_at)))}`));
    }

    const voters = createElement("div", "poll-voters");
    voters.append(createElement("span", "", `${poll.voters.length} hlasujících`));
    copy.append(voters);

    const formArea = createElement("form", "poll-form-area");
    formArea.dataset.pollId = poll.id;
    const options = createElement("div", "poll-options");
    const storedVote = parseStoredVote(poll.id);

    for (const option of poll.options) {
      const optionBlock = createElement("div", "poll-option-block");
      const label = createElement("label", "poll-option");
      const input = document.createElement("input");
      input.type = poll.allow_multiple ? "checkbox" : "radio";
      input.name = `poll-${poll.id}`;
      input.value = option.id;
      input.checked = storedVote.includes(option.id);
      const date = createElement("span", "poll-option-date");
      date.append(
        createElement("strong", "", capitalize(dateLong.format(new Date(option.starts_at)))),
        createElement("span", "", option.label || "Navržený termín"),
      );
      label.append(input, date, createElement("span", "vote-count", String(option.vote_count)));

      const participantList = createElement("div", "option-participants");
      const selectedVoters = poll.voters.filter((voter) => voter.option_ids.includes(option.id));
      if (!selectedVoters.length) {
        participantList.append(createElement("p", "participant-empty", "Zatím nikdo"));
      } else {
        for (const voter of selectedVoters) {
          participantList.append(renderParticipantRow(voter, {
            deleteContext: "z celé ankety",
            onRename: (nickname) => renamePollParticipant(poll, voter, nickname),
            onDelete: () => deletePollParticipant(poll, voter),
          }));
        }
      }
      optionBlock.append(label, participantList);
      options.append(optionBlock);
    }

    const submitRow = createElement("div", "poll-submit-row");
    submitRow.append(
      createElement("small", "", poll.allow_multiple ? "Můžeš vybrat více termínů." : "Vyber jeden termín."),
    );
    const submit = createElement("button", "button button-primary", storedVote.length ? "Upravit hlas" : "Odeslat hlas");
    submit.type = "submit";
    submitRow.append(submit);
    formArea.append(options, submitRow);

    formArea.addEventListener("submit", async (event) => {
      event.preventDefault();
      const nickname = nicknameInput.value.trim();
      if (!nickname) {
        showToast("Nejdřív napiš přezdívku.");
        nicknameInput.focus();
        return;
      }
      const selected = Array.from(formArea.querySelectorAll("input:checked"), (input) => input.value);
      if (!selected.length) {
        showToast("Vyber alespoň jeden termín.");
        return;
      }
      setButtonBusy(submit, true, "Ukládám…");
      try {
        state.playerData = await api.submitVote(state.playerCode, poll.id, nickname, playerToken(), selected);
        storageSet(`${VOTE_STORAGE_PREFIX}${poll.id}`, JSON.stringify(selected));
        storageSet(PLAYER_NICKNAME_KEY, nickname);
        renderPlayerData();
        showToast("Hlas je uložený.");
      } catch (error) {
        showToast(playerErrorMessage(error));
        setButtonBusy(submit, false);
      }
    });

    card.append(copy, formArea);
    list.append(card);
  }
}

function dateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

async function respondToGame(gameId, status, button) {
  const nickname = nicknameInput.value.trim();
  if (!nickname) {
    showToast("Nejdřív napiš přezdívku.");
    nicknameInput.focus();
    return;
  }
  setButtonBusy(button, true, "Ukládám…");
  try {
    state.playerData = await api.setGameResponse(state.playerCode, gameId, nickname, playerToken(), status);
    storageSet(PLAYER_NICKNAME_KEY, nickname);
    renderPlayerData();
    showToast("Účast je uložená.");
  } catch (error) {
    showToast(playerErrorMessage(error));
    setButtonBusy(button, false);
  }
}

function renderGameCard(game) {
  const card = createElement("article", "game-card");
  card.dataset.gameId = game.id;
  const starts = new Date(game.starts_at);
  const date = createElement("div", "game-date");
  date.append(
    createElement("strong", "", dateShort.format(starts)),
    createElement("span", "", timeOnly.format(starts)),
  );
  const info = createElement("div", "game-info");
  info.append(createElement("h3", "", game.title));
  if (game.address) info.append(createElement("p", "game-address", game.address));
  if (game.note) info.append(createElement("p", "", game.note));
  if (game.status === "cancelled") info.append(createElement("p", "", "Tato hra byla zrušena."));

  if (game.status === "scheduled") {
    const row = createElement("div", "response-row");
    for (const [status, label] of [["yes", "Přijdu"], ["maybe", "Možná"], ["no", "Nepřijdu"]]) {
      const button = createElement("button", "response-button", label);
      button.type = "button";
      button.addEventListener("click", () => respondToGame(game.id, status, button));
      row.append(button);
    }
    info.append(row);
  }
  const attendeeList = createElement("div", "attendee-list");
  if (!game.responses.length) {
    attendeeList.append(createElement("p", "participant-empty", "Zatím nikdo neodpověděl."));
  } else {
    const statusLabels = { yes: "Přijdu", maybe: "Možná", no: "Nepřijdu" };
    for (const response of game.responses) {
      attendeeList.append(renderParticipantRow(response, {
        statusLabel: statusLabels[response.status],
        deleteContext: "z této hry",
        onRename: (nickname) => renameGameParticipant(game, response, nickname),
        onDelete: () => deleteGameParticipant(game, response),
      }));
    }
  }
  info.append(attendeeList);
  card.append(date, info);
  return card;
}

function renderPollDateCard(poll, option) {
  const starts = new Date(option.starts_at);
  const card = createElement("article", "game-card proposal-card");
  card.dataset.pollOptionId = option.id;
  const date = createElement("div", "game-date");
  date.append(
    createElement("strong", "", dateShort.format(starts)),
    createElement("span", "", timeOnly.format(starts)),
  );
  const info = createElement("div", "game-info");
  info.append(
    createElement("p", "eyebrow", "Termín z ankety"),
    createElement("h3", "", poll.title),
  );
  if (option.label) info.append(createElement("p", "", option.label));

  const participantList = createElement("div", "attendee-list");
  const selectedVoters = poll.voters.filter((voter) => voter.option_ids.includes(option.id));
  if (!selectedVoters.length) {
    participantList.append(createElement("p", "participant-empty", "Zatím nikdo"));
  } else {
    for (const voter of selectedVoters) {
      participantList.append(renderParticipantRow(voter, {
        deleteContext: "z celé ankety",
        onRename: (nickname) => renamePollParticipant(poll, voter, nickname),
        onDelete: () => deletePollParticipant(poll, voter),
      }));
    }
  }
  info.append(participantList);
  card.append(date, info);
  return card;
}

function renderCalendar() {
  const cursor = state.calendarCursor;
  document.querySelector("#calendar-title").textContent = capitalize(monthTitle.format(cursor));
  const grid = document.querySelector("#calendar-grid");
  grid.replaceChildren();
  for (const name of ["Po", "Út", "St", "Čt", "Pá", "So", "Ne"]) {
    grid.append(createElement("div", "calendar-weekday", name));
  }

  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const mondayOffset = (first.getDay() + 6) % 7;
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - mondayOffset);
  const today = dateKey(new Date());
  const gamesByDay = new Map();
  const proposalsByDay = new Map();

  for (const game of state.playerData.games) {
    const key = dateKey(new Date(game.starts_at));
    if (!gamesByDay.has(key)) gamesByDay.set(key, []);
    gamesByDay.get(key).push(game);
  }
  for (const poll of state.playerData.polls) {
    for (const option of poll.options) {
      const key = dateKey(new Date(option.starts_at));
      if (!proposalsByDay.has(key)) proposalsByDay.set(key, []);
      proposalsByDay.get(key).push({
        poll,
        option,
        participants: poll.voters.filter((voter) => voter.option_ids.includes(option.id)),
      });
    }
  }

  for (let index = 0; index < 42; index += 1) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    const key = dateKey(date);
    const day = createElement("div", "calendar-day");
    day.classList.toggle("is-outside", date.getMonth() !== cursor.getMonth());
    day.classList.toggle("is-today", key === today);
    day.append(createElement("span", "day-number", String(date.getDate())));

    for (const game of gamesByDay.get(key) || []) {
      const attending = game.responses.filter((response) => response.status !== "no");
      const button = createElement("button", "calendar-event");
      button.type = "button";
      button.append(
        createElement("strong", "", `${timeOnly.format(new Date(game.starts_at))} ${game.title}`),
        createElement("span", "", attending.map((response) => response.nickname).join(", ") || "Zatím nikdo"),
      );
      button.addEventListener("click", () => {
        const target = document.querySelector(`[data-game-id="${game.id}"]`);
        target?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      day.append(button);
    }
    const proposals = proposalsByDay.get(key) || [];
    for (const proposal of proposals) {
      const button = createElement("button", "calendar-proposal");
      button.type = "button";
      button.append(
        createElement("strong", "", timeOnly.format(new Date(proposal.option.starts_at))),
        createElement("span", "", proposal.participants.map((voter) => voter.nickname).join(", ") || "Zatím nikdo"),
      );
      button.addEventListener("click", () => {
        const target = document.querySelector(`[data-poll-option-id="${proposal.option.id}"]`);
        target?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      day.append(button);
    }
    grid.append(day);
  }

  const upcoming = document.querySelector("#upcoming-games");
  upcoming.replaceChildren();
  const timeline = [
    ...state.playerData.games.map((game) => ({ type: "game", startsAt: game.starts_at, game })),
    ...state.playerData.polls.flatMap((poll) => poll.options.map((option) => ({
      type: "proposal",
      startsAt: option.starts_at,
      poll,
      option,
    }))),
  ].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  if (!timeline.length) {
    const empty = createElement("div", "empty-state");
    empty.append(createElement("strong", "", "Kalendář je zatím prázdný"), document.createTextNode("Termíny se objeví tady."));
    upcoming.append(empty);
  } else {
    for (const item of timeline) {
      upcoming.append(item.type === "game" ? renderGameCard(item.game) : renderPollDateCard(item.poll, item.option));
    }
  }
}

function renderPlayerData() {
  renderPolls();
  renderCalendar();
}

document.querySelector("#calendar-prev").addEventListener("click", () => {
  state.calendarCursor = new Date(state.calendarCursor.getFullYear(), state.calendarCursor.getMonth() - 1, 1);
  renderCalendar();
});

document.querySelector("#calendar-next").addEventListener("click", () => {
  state.calendarCursor = new Date(state.calendarCursor.getFullYear(), state.calendarCursor.getMonth() + 1, 1);
  renderCalendar();
});

const adminLoginPanel = document.querySelector("#admin-login-panel");
const adminDashboard = document.querySelector("#admin-dashboard");
const adminSignout = document.querySelector("#admin-signout");

function showAdminLogin() {
  adminLoginPanel.hidden = false;
  adminDashboard.hidden = true;
  adminSignout.hidden = true;
  state.adminData = null;
}

async function initializeAdminView() {
  if (!api.getAdminSession()) {
    showAdminLogin();
    return;
  }
  if (state.adminData || state.adminLoading) return;
  state.adminLoading = true;
  try {
    await refreshAdminData();
    adminLoginPanel.hidden = true;
    adminDashboard.hidden = false;
    adminSignout.hidden = false;
  } catch {
    await api.signOutAdmin().catch(() => {});
    showAdminLogin();
  } finally {
    state.adminLoading = false;
  }
}

document.querySelector("#admin-login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type='submit']");
  const message = document.querySelector("#admin-login-message");
  setMessage(message, "");
  setButtonBusy(button, true, "Přihlašuji…");
  try {
    await api.signInAdmin(
      document.querySelector("#admin-email").value,
      document.querySelector("#admin-password").value,
    );
    form.reset();
    await refreshAdminData();
    adminLoginPanel.hidden = true;
    adminDashboard.hidden = false;
    adminSignout.hidden = false;
  } catch (error) {
    setMessage(message, error.message === "admin_required" ? "Tento účet nemá ALL IN oprávnění." : "E-mail nebo heslo nesedí.");
  } finally {
    setButtonBusy(button, false);
  }
});

adminSignout.addEventListener("click", async () => {
  await api.signOutAdmin().catch(() => {});
  showAdminLogin();
});

for (const button of document.querySelectorAll("[data-admin-tab]")) {
  button.addEventListener("click", () => selectAdminTab(button.dataset.adminTab));
}

function selectAdminTab(tab) {
  document.querySelectorAll("[data-admin-tab]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.adminTab === tab);
  });
  document.querySelectorAll("[data-admin-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.adminPanel !== tab;
  });
}

async function refreshAdminData() {
  state.adminData = await api.adminSnapshot();
  if (state.adminData.content) {
    state.content = normalizeContent(state.adminData.content);
    renderPublicContent();
  }
  renderAdminPolls();
  renderAdminGames();
  fillContentForm();
}

function removeButton(onRemove) {
  const button = createElement("button", "remove-row", "×");
  button.type = "button";
  button.setAttribute("aria-label", "Odstranit");
  button.addEventListener("click", onRemove);
  return button;
}

function addPollOptionRow(value = {}) {
  const editor = document.querySelector("#poll-options-editor");
  const row = createElement("div", "repeat-row");
  const dateInput = document.createElement("input");
  dateInput.type = "datetime-local";
  dateInput.required = true;
  dateInput.className = "poll-option-time";
  dateInput.value = value.starts_at ? toLocalInput(value.starts_at) : "";
  const labelInput = document.createElement("input");
  labelInput.type = "text";
  labelInput.maxLength = 100;
  labelInput.placeholder = "Poznámka k termínu";
  labelInput.className = "poll-option-label";
  labelInput.value = value.label || "";
  row.append(dateInput, labelInput, removeButton(() => row.remove()));
  editor.append(row);
}

document.querySelector("#add-poll-option").addEventListener("click", () => addPollOptionRow());

function resetPollForm() {
  document.querySelector("#poll-form").reset();
  document.querySelector("#poll-title").value = "Kdy se sejdeme?";
  document.querySelector("#poll-multiple").checked = true;
  document.querySelector("#poll-options-editor").replaceChildren();
  addPollOptionRow();
  addPollOptionRow();
}

document.querySelector("#poll-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type='submit']");
  const message = document.querySelector("#poll-form-message");
  const rows = Array.from(document.querySelectorAll("#poll-options-editor .repeat-row"));
  if (rows.length < 2) {
    setMessage(message, "Přidej alespoň dva termíny.");
    return;
  }
  const options = rows.map((row) => ({
    starts_at: new Date(row.querySelector(".poll-option-time").value).toISOString(),
    label: row.querySelector(".poll-option-label").value.trim(),
  }));
  const closesValue = document.querySelector("#poll-closes").value;
  setButtonBusy(button, true, "Vytvářím…");
  setMessage(message, "");
  try {
    await api.createPoll({
      title: document.querySelector("#poll-title").value.trim(),
      note: document.querySelector("#poll-note").value.trim(),
      status: "open",
      allow_multiple: document.querySelector("#poll-multiple").checked,
      closes_at: closesValue ? new Date(closesValue).toISOString() : null,
    }, options);
    resetPollForm();
    await refreshAdminData();
    setMessage(message, "Anketa je zveřejněná.", true);
  } catch {
    setMessage(message, "Anketu se nepodařilo vytvořit.");
  } finally {
    setButtonBusy(button, false);
  }
});

function pollStatusLabel(status) {
  return ({ open: "Otevřená", closed: "Uzavřená", draft: "Koncept" })[status] || status;
}

function renderAdminPolls() {
  const list = document.querySelector("#admin-polls-list");
  list.replaceChildren();
  if (!state.adminData?.polls.length) {
    list.append(createElement("div", "empty-state", "Zatím žádná anketa."));
    return;
  }

  for (const poll of state.adminData.polls) {
    const record = createElement("article", "admin-record");
    const top = createElement("div", "record-topline");
    top.append(
      createElement("h3", "", poll.title),
      createElement("span", `status-chip ${poll.status}`, pollStatusLabel(poll.status)),
    );
    record.append(top);
    if (poll.note) record.append(createElement("p", "", poll.note));
    const options = state.adminData.options.filter((option) => option.poll_id === poll.id);
    const optionList = createElement("div", "record-options");
    for (const option of options) {
      const votes = state.adminData.votes.filter((vote) => vote.option_id === option.id).length;
      const line = createElement("div", "record-option");
      line.append(
        createElement("span", "", capitalize(dateLong.format(new Date(option.starts_at)))),
        createElement("strong", "", `${votes} hlasů`),
      );
      optionList.append(line);
    }
    record.append(optionList);
    const actions = createElement("div", "record-actions");
    const toggle = createElement("button", "record-action", poll.status === "open" ? "Uzavřít" : "Znovu otevřít");
    toggle.type = "button";
    toggle.addEventListener("click", async () => {
      await api.updatePoll(poll.id, { status: poll.status === "open" ? "closed" : "open" });
      await refreshAdminData();
    });
    actions.append(toggle);
    for (const option of options) {
      const schedule = createElement("button", "record-action", `Hra ${dateShort.format(new Date(option.starts_at))}`);
      schedule.type = "button";
      schedule.addEventListener("click", () => prefillGame(option.starts_at, poll.title));
      actions.append(schedule);
    }
    const remove = createElement("button", "record-action danger", "Smazat");
    remove.type = "button";
    remove.addEventListener("click", async () => {
      if (!window.confirm("Smazat anketu včetně všech hlasů?")) return;
      await api.deletePoll(poll.id);
      await refreshAdminData();
    });
    actions.append(remove);
    record.append(actions);
    list.append(record);
  }
}

function toLocalInput(value) {
  if (!value) return "";
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function resetGameForm() {
  document.querySelector("#game-form").reset();
  document.querySelector("#game-id").value = "";
  document.querySelector("#game-title").value = "Poker";
  document.querySelector("#game-status").value = "scheduled";
  document.querySelector("#game-form-title").textContent = "Nová hra";
  setMessage(document.querySelector("#game-form-message"), "");
}

function prefillGame(startsAt, title = "Poker") {
  resetGameForm();
  document.querySelector("#game-title").value = title.replace(/^Kdy\s+/i, "") || "Poker";
  document.querySelector("#game-starts").value = toLocalInput(startsAt);
  selectAdminTab("games");
  document.querySelector("#game-address").focus();
}

document.querySelector("#game-form-reset").addEventListener("click", resetGameForm);

document.querySelector("#game-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type='submit']");
  const message = document.querySelector("#game-form-message");
  const id = document.querySelector("#game-id").value;
  const ends = document.querySelector("#game-ends").value;
  const game = {
    title: document.querySelector("#game-title").value.trim(),
    starts_at: new Date(document.querySelector("#game-starts").value).toISOString(),
    ends_at: ends ? new Date(ends).toISOString() : null,
    address: document.querySelector("#game-address").value.trim(),
    note: document.querySelector("#game-note").value.trim(),
    status: document.querySelector("#game-status").value,
  };
  setButtonBusy(button, true, "Ukládám…");
  setMessage(message, "");
  try {
    if (id) await api.updateGame(id, game);
    else await api.createGame(game);
    resetGameForm();
    await refreshAdminData();
    setMessage(message, "Hra je uložená.", true);
  } catch {
    setMessage(message, "Hru se nepodařilo uložit.");
  } finally {
    setButtonBusy(button, false);
  }
});

function fillGameForm(game) {
  document.querySelector("#game-id").value = game.id;
  document.querySelector("#game-title").value = game.title;
  document.querySelector("#game-starts").value = toLocalInput(game.starts_at);
  document.querySelector("#game-ends").value = toLocalInput(game.ends_at);
  document.querySelector("#game-address").value = game.address;
  document.querySelector("#game-note").value = game.note;
  document.querySelector("#game-status").value = game.status;
  document.querySelector("#game-form-title").textContent = "Upravit hru";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderAdminGames() {
  const list = document.querySelector("#admin-games-list");
  list.replaceChildren();
  if (!state.adminData?.games.length) {
    list.append(createElement("div", "empty-state", "Kalendář je zatím prázdný."));
    return;
  }
  for (const game of state.adminData.games) {
    const record = createElement("article", "admin-record");
    const top = createElement("div", "record-topline");
    top.append(
      createElement("h3", "", game.title),
      createElement("span", `status-chip ${game.status}`, game.status === "scheduled" ? "Platí" : "Zrušeno"),
    );
    record.append(top, createElement("p", "", capitalize(dateLong.format(new Date(game.starts_at)))));
    if (game.address) record.append(createElement("p", "", game.address));
    const responses = state.adminData.responses.filter((item) => item.game_id === game.id);
    record.append(createElement("p", "", responseSummary(responses)));
    const actions = createElement("div", "record-actions");
    const edit = createElement("button", "record-action", "Upravit");
    edit.type = "button";
    edit.addEventListener("click", () => fillGameForm(game));
    const remove = createElement("button", "record-action danger", "Smazat");
    remove.type = "button";
    remove.addEventListener("click", async () => {
      if (!window.confirm("Smazat tuto hru i odpovědi hráčů?")) return;
      await api.deleteGame(game.id);
      await refreshAdminData();
    });
    actions.append(edit, remove);
    record.append(actions);
    list.append(record);
  }
}

function addEtiquetteEditorRow(item = { title: "", body: "" }) {
  const editor = document.querySelector("#etiquette-editor");
  const row = createElement("div", "repeat-row is-stacked etiquette-editor-row");
  const title = document.createElement("input");
  title.type = "text";
  title.placeholder = "Nadpis";
  title.className = "item-title";
  title.value = item.title;
  const body = document.createElement("textarea");
  body.rows = 2;
  body.placeholder = "Vysvětlení";
  body.className = "item-body";
  body.value = item.body;
  row.append(title, body, removeButton(() => row.remove()));
  editor.append(row);
}

function addHouseCodeEditorRow(item = { title: "", body: "" }) {
  const editor = document.querySelector("#house-code-editor");
  const row = createElement("div", "repeat-row is-stacked house-code-editor-row");
  const title = document.createElement("input");
  title.type = "text";
  title.placeholder = "Nadpis zásady";
  title.className = "item-title";
  title.value = item.title;
  const body = document.createElement("textarea");
  body.rows = 2;
  body.placeholder = "Vysvětlení";
  body.className = "item-body";
  body.value = item.body;
  row.append(title, body, removeButton(() => row.remove()));
  editor.append(row);
}

function addVariantEditorRow(item = { name: "", label: "", description: "", details: [] }) {
  const editor = document.querySelector("#variants-editor");
  const row = createElement("div", "repeat-row is-stacked variant-editor-row");
  const name = document.createElement("input");
  name.type = "text";
  name.placeholder = "Název varianty";
  name.className = "variant-name";
  name.value = item.name;
  const label = document.createElement("input");
  label.type = "text";
  label.placeholder = "Krátký štítek";
  label.className = "variant-label-input wide-input";
  label.value = item.label;
  const description = document.createElement("textarea");
  description.rows = 3;
  description.placeholder = "Pravidla varianty";
  description.className = "variant-description";
  description.value = item.description;
  const details = document.createElement("input");
  details.type = "text";
  details.placeholder = "Detaily oddělené čárkou";
  details.className = "variant-details wide-input";
  details.value = (item.details || []).join(", ");
  row.append(name, label, description, details, removeButton(() => row.remove()));
  editor.append(row);
}

document.querySelector("#add-etiquette").addEventListener("click", () => addEtiquetteEditorRow());
document.querySelector("#add-house-code").addEventListener("click", () => addHouseCodeEditorRow());
document.querySelector("#add-variant").addEventListener("click", () => addVariantEditorRow());

function fillContentForm() {
  document.querySelector("#content-brand").value = state.content.brand.name;
  document.querySelector("#content-rules-intro").value = state.content.rules.intro;
  document.querySelector("#content-variants-intro").value = state.content.variants.intro;
  const etiquette = document.querySelector("#etiquette-editor");
  etiquette.replaceChildren();
  state.content.rules.etiquette.forEach(addEtiquetteEditorRow);
  const houseCode = document.querySelector("#house-code-editor");
  houseCode.replaceChildren();
  state.content.rules.houseCode.forEach(addHouseCodeEditorRow);
  const variants = document.querySelector("#variants-editor");
  variants.replaceChildren();
  state.content.variants.items.forEach(addVariantEditorRow);
}

document.querySelector("#content-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button[type='submit']");
  const message = document.querySelector("#content-form-message");
  const etiquette = Array.from(document.querySelectorAll(".etiquette-editor-row"), (row) => ({
    title: row.querySelector(".item-title").value.trim(),
    body: row.querySelector(".item-body").value.trim(),
  })).filter((item) => item.title && item.body);
  const houseCode = Array.from(document.querySelectorAll(".house-code-editor-row"), (row) => ({
    title: row.querySelector(".item-title").value.trim(),
    body: row.querySelector(".item-body").value.trim(),
  })).filter((item) => item.title && item.body);
  const variants = Array.from(document.querySelectorAll(".variant-editor-row"), (row) => ({
    name: row.querySelector(".variant-name").value.trim(),
    label: row.querySelector(".variant-label-input").value.trim(),
    description: row.querySelector(".variant-description").value.trim(),
    details: row.querySelector(".variant-details").value.split(",").map((item) => item.trim()).filter(Boolean),
  })).filter((item) => item.name);
  const content = {
    brand: { name: document.querySelector("#content-brand").value.trim() },
    rules: {
      intro: document.querySelector("#content-rules-intro").value.trim(),
      etiquette,
      houseCode,
    },
    variants: {
      intro: document.querySelector("#content-variants-intro").value.trim(),
      items: variants,
    },
  };
  setButtonBusy(button, true, "Ukládám…");
  try {
    await api.updateSiteContent(content);
    state.content = content;
    renderPublicContent();
    setMessage(message, "Texty jsou uložené.", true);
  } catch {
    setMessage(message, "Texty se nepodařilo uložit.");
  } finally {
    setButtonBusy(button, false);
  }
});

document.querySelector("#access-code-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type='submit']");
  const message = document.querySelector("#access-code-message");
  const code = document.querySelector("#new-player-code").value;
  const confirmCode = document.querySelector("#confirm-player-code").value;
  if (code !== confirmCode) {
    setMessage(message, "Hesla nejsou stejná.");
    return;
  }
  if (code.length < 8) {
    setMessage(message, "Heslo musí mít alespoň 8 znaků.");
    return;
  }
  setButtonBusy(button, true, "Měním…");
  try {
    await api.setPlayerAccessCode(code);
    form.reset();
    setMessage(message, "Hráčské heslo je změněné.", true);
  } catch {
    setMessage(message, "Heslo se nepodařilo změnit.");
  } finally {
    setButtonBusy(button, false);
  }
});

resetPollForm();
resetGameForm();
renderPublicContent();
loadPublicContent();
showView(window.location.hash.slice(1), false);
