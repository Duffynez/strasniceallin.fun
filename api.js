import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./supabase-config.js";

const SESSION_KEY = "sai_admin_session";

function apiHeaders(token, extra = {}) {
  const headers = {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    "Content-Type": "application/json",
    ...extra,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function parseResponse(response) {
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { message: text };
    }
  }

  if (!response.ok) {
    const error = new Error(payload?.message || payload?.error_description || payload?.error || "request_failed");
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

async function request(path, options = {}) {
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    method: options.method || "GET",
    headers: apiHeaders(options.token, options.headers),
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return parseResponse(response);
}

function readSession() {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
  } catch {
    sessionStorage.removeItem(SESSION_KEY);
    return null;
  }
}

function saveSession(session) {
  const stored = {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: Date.now() + session.expires_in * 1000,
    user: session.user,
  };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(stored));
  return stored;
}

async function refreshSession(session) {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: apiHeaders(),
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  return saveSession(await parseResponse(response));
}

async function adminToken() {
  let session = readSession();
  if (!session) throw new Error("admin_session_missing");
  if (session.expires_at - Date.now() < 60_000) {
    session = await refreshSession(session);
  }
  return session.access_token;
}

async function table(path, options = {}) {
  return request(`/rest/v1/${path}`, {
    ...options,
    token: options.token || await adminToken(),
  });
}

export const api = {
  async loadPublicContent() {
    const rows = await request("/rest/v1/site_content?id=eq.main&select=content");
    return rows?.[0]?.content || null;
  },

  async unlockPlayer(accessCode) {
    return request("/rest/v1/rpc/guest_snapshot", {
      method: "POST",
      body: { p_access_code: accessCode },
    });
  },

  async submitVote(accessCode, pollId, nickname, voterToken, optionIds) {
    return request("/rest/v1/rpc/submit_vote", {
      method: "POST",
      body: {
        p_access_code: accessCode,
        p_poll_id: pollId,
        p_nickname: nickname,
        p_voter_token: voterToken,
        p_option_ids: optionIds,
      },
    });
  },

  async setGameResponse(accessCode, gameId, nickname, voterToken, status) {
    return request("/rest/v1/rpc/set_game_response", {
      method: "POST",
      body: {
        p_access_code: accessCode,
        p_game_id: gameId,
        p_nickname: nickname,
        p_voter_token: voterToken,
        p_status: status,
      },
    });
  },

  async managePollVoter(accessCode, pollId, voterId, nickname, shouldDelete = false) {
    return request("/rest/v1/rpc/manage_poll_voter", {
      method: "POST",
      body: {
        p_access_code: accessCode,
        p_poll_id: pollId,
        p_voter_id: voterId,
        p_nickname: nickname,
        p_delete: shouldDelete,
      },
    });
  },

  async manageGameResponse(accessCode, gameId, responseId, nickname, shouldDelete = false) {
    return request("/rest/v1/rpc/manage_game_response", {
      method: "POST",
      body: {
        p_access_code: accessCode,
        p_game_id: gameId,
        p_response_id: responseId,
        p_nickname: nickname,
        p_delete: shouldDelete,
      },
    });
  },

  getAdminSession() {
    return readSession();
  },

  async signInAdmin(email, password) {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: apiHeaders(),
      body: JSON.stringify({ email, password }),
    });
    const session = saveSession(await parseResponse(response));
    const rows = await request("/rest/v1/admins?select=user_id", { token: session.access_token });
    if (!rows?.length) {
      sessionStorage.removeItem(SESSION_KEY);
      throw new Error("admin_required");
    }
    return session;
  },

  async signOutAdmin() {
    const session = readSession();
    sessionStorage.removeItem(SESSION_KEY);
    if (!session?.access_token) return;
    await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: "POST",
      headers: apiHeaders(session.access_token),
    });
  },

  async adminSnapshot() {
    const token = await adminToken();
    const paths = [
      "site_content?id=eq.main&select=content",
      "polls?select=*&order=created_at.desc",
      "poll_options?select=*&order=sort_order.asc,starts_at.asc",
      "poll_voters?select=*",
      "poll_votes?select=*",
      "games?select=*&order=starts_at.asc",
      "game_responses?select=*",
    ];
    const [content, polls, options, voters, votes, games, responses] = await Promise.all(
      paths.map((path) => request(`/rest/v1/${path}`, { token })),
    );
    return {
      content: content?.[0]?.content || null,
      polls,
      options,
      voters,
      votes,
      games,
      responses,
    };
  },

  async updateSiteContent(content) {
    return table("site_content?id=eq.main", {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: { content, updated_at: new Date().toISOString() },
    });
  },

  async createPoll(poll, options) {
    const created = await table("polls", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: poll,
    });
    const pollId = created[0].id;
    try {
      await table("poll_options", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: options.map((option, index) => ({ ...option, poll_id: pollId, sort_order: index })),
      });
    } catch (error) {
      await table(`polls?id=eq.${pollId}`, { method: "DELETE" });
      throw error;
    }
    return pollId;
  },

  async updatePoll(pollId, changes) {
    return table(`polls?id=eq.${pollId}`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: { ...changes, updated_at: new Date().toISOString() },
    });
  },

  async deletePoll(pollId) {
    return table(`polls?id=eq.${pollId}`, { method: "DELETE" });
  },

  async createGame(game) {
    return table("games", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: game,
    });
  },

  async updateGame(gameId, changes) {
    return table(`games?id=eq.${gameId}`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: { ...changes, updated_at: new Date().toISOString() },
    });
  },

  async deleteGame(gameId) {
    return table(`games?id=eq.${gameId}`, { method: "DELETE" });
  },

  async setPlayerAccessCode(newCode) {
    return request("/rest/v1/rpc/set_player_access_code", {
      method: "POST",
      token: await adminToken(),
      body: { p_new_code: newCode },
    });
  },
};
