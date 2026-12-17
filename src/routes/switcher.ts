/**
 * Switcher Routes — Live OBS-style WebRTC Video Switcher signaling & session API.
 *
 * Manages broadcast session state and relays targeted WebRTC signaling
 * (SDP offer/answer and ICE candidates) between a single authenticated
 * Broadcaster and multiple unauthenticated Receivers.
 */
import { Elysia, t } from "elysia";
import { authGuard, requireAuth, isValidToken } from "../middleware/auth-guard";

// ── In-memory switcher state ─────────────────────────────────
interface SwitcherState {
  live: boolean;
  activeScene: string | null;
  startedAt: number | null;
  broadcasterWs: any | null;
  broadcasterKey: any | null;
  receivers: Map<string, any>;
  socketKeyToClientId: Map<any, string>;
}

const state: SwitcherState = {
  live: false,
  activeScene: null,
  startedAt: null,
  broadcasterWs: null,
  broadcasterKey: null,
  receivers: new Map(),
  socketKeyToClientId: new Map(),
};

function getSocketKey(ws: any): any {
  return ws?.id ?? ws?.raw ?? ws;
}

function generateClientId(): string {
  try {
    return `rx_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  } catch {
    return `rx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
}

// ── WebSocket helpers ────────────────────────────────────────
function isSocketAlive(ws: any): boolean {
  if (!ws) return false;
  const readyState = ws.readyState ?? ws.raw?.readyState;
  if (readyState === undefined) return typeof ws.send === "function";
  return readyState === 1; // WebSocket.OPEN
}

function sendTo(ws: any, data: object): boolean {
  try {
    if (ws && isSocketAlive(ws)) {
      ws.send(JSON.stringify(data));
      return true;
    }
  } catch {
    // ignore send errors on closing sockets
  }
  return false;
}

function broadcastToReceivers(data: object) {
  pruneDeadSockets();
  for (const [, ws] of state.receivers) {
    sendTo(ws, data);
  }
}

function pruneDeadSockets() {
  const removedIds: string[] = [];
  for (const [clientId, ws] of Array.from(state.receivers.entries())) {
    if (!isSocketAlive(ws)) {
      try { ws.close(); } catch {}
      state.receivers.delete(clientId);
      state.socketKeyToClientId.delete(getSocketKey(ws));
      removedIds.push(clientId);
    }
  }

  if (state.broadcasterWs && !isSocketAlive(state.broadcasterWs)) {
    state.broadcasterWs = null;
    state.broadcasterKey = null;
    if (state.live) {
      state.live = false;
      state.startedAt = null;
      for (const [, ws] of state.receivers) {
        sendTo(ws, { type: "broadcast_stopped", reason: "broadcaster_disconnected" });
      }
    }
  }

  if (removedIds.length > 0 && state.broadcasterWs && isSocketAlive(state.broadcasterWs)) {
    for (const clientId of removedIds) {
      sendTo(state.broadcasterWs, {
        type: "receiver_left",
        clientId,
        receiverCount: state.receivers.size,
      });
    }
  }
}

function extractAuthToken(ws: any, queryToken?: string): string | undefined {
  let authToken: unknown = queryToken || ws.data?.cookie?.session?.value;
  if (typeof authToken === "string" && authToken.includes("%3A")) {
    try { authToken = decodeURIComponent(authToken); } catch {}
  }
  if (!authToken && ws.data?.headers) {
    const rawCookie =
      ws.data.headers?.cookie ||
      (typeof ws.data.headers?.get === "function" ? ws.data.headers.get("cookie") : undefined);
    if (rawCookie && typeof rawCookie === "string") {
      const m = rawCookie.match(/(?:^|;\s*)session=([^;]+)/);
      if (m) {
        try { authToken = decodeURIComponent(m[1]); } catch { authToken = m[1]; }
      }
    }
  }
  return typeof authToken === "string" ? authToken : undefined;
}

export function getSwitcherStatus() {
  pruneDeadSockets();
  return {
    live: state.live,
    broadcasterConnected: !!(state.broadcasterWs && isSocketAlive(state.broadcasterWs)),
    receiverCount: state.receivers.size,
    activeScene: state.activeScene,
    startedAt: state.startedAt,
  };
}

/** Reset switcher state (primarily for tests & clean teardown) */
export function resetSwitcherState() {
  for (const [, ws] of state.receivers) {
    try { ws.close(); } catch {}
  }
  if (state.broadcasterWs) {
    try { state.broadcasterWs.close(); } catch {}
  }
  state.live = false;
  state.activeScene = null;
  state.startedAt = null;
  state.broadcasterWs = null;
  state.broadcasterKey = null;
  state.receivers.clear();
  state.socketKeyToClientId.clear();
}

function startBroadcast(activeScene?: string | null) {
  pruneDeadSockets();
  if (!state.live) {
    state.live = true;
    state.startedAt = Date.now();
  }
  if (activeScene !== undefined) {
    state.activeScene = activeScene;
  }

  const payload = {
    type: "broadcast_started",
    activeScene: state.activeScene,
    startedAt: state.startedAt,
  };
  broadcastToReceivers(payload);

  if (state.broadcasterWs && isSocketAlive(state.broadcasterWs)) {
    sendTo(state.broadcasterWs, {
      ...payload,
      receivers: Array.from(state.receivers.keys()),
      receiverCount: state.receivers.size,
    });
  }
}

function stopBroadcast(reason?: string) {
  pruneDeadSockets();
  state.live = false;
  state.startedAt = null;

  const payload: Record<string, unknown> = { type: "broadcast_stopped" };
  if (reason) payload.reason = reason;

  broadcastToReceivers(payload);
  if (state.broadcasterWs && isSocketAlive(state.broadcasterWs)) {
    sendTo(state.broadcasterWs, payload);
  }
}

// ── Public API (no auth — for receiver pages) ────────────────
const switcherPublicApi = new Elysia({ prefix: "/api/switcher" })
  .get("/status", () => getSwitcherStatus());

// ── Protected API routes (require auth) ──────────────────────
const switcherProtectedApi = requireAuth(
  new Elysia({ prefix: "/api/switcher" }).use(authGuard),
  (app) =>
    app
      .post(
        "/start",
        ({ body }: { body?: { activeScene?: string } | null }) => {
          startBroadcast(body?.activeScene);
          return {
            success: true,
            ...getSwitcherStatus(),
          };
        },
        {
          body: t.Optional(
            t.Object({
              activeScene: t.Optional(t.String()),
            })
          ),
        }
      )
      .post("/stop", () => {
        stopBroadcast();
        return {
          success: true,
          ...getSwitcherStatus(),
        };
      })
);

// ── WebSocket Signaling Route ────────────────────────────────
const switcherWs = new Elysia().ws("/ws/switcher", {
  query: t.Object({
    role: t.String(),
    token: t.Optional(t.String()),
  }),

  async open(ws) {
    const { role, token } = ws.data.query;

    if (role === "broadcaster") {
      const authToken = extractAuthToken(ws, token);
      if (!(await isValidToken(authToken))) {
        sendTo(ws, { type: "error", message: "Unauthorized" });
        ws.close();
        return;
      }

      pruneDeadSockets();

      const wsKey = getSocketKey(ws);
      if (state.broadcasterWs && state.broadcasterKey !== wsKey) {
        sendTo(state.broadcasterWs, {
          type: "replaced",
          message: "Another broadcaster connected",
        });
        try { state.broadcasterWs.close(); } catch {}
      }

      state.broadcasterWs = ws;
      state.broadcasterKey = wsKey;

      sendTo(ws, {
        type: "connected",
        role: "broadcaster",
        live: state.live,
        activeScene: state.activeScene,
        startedAt: state.startedAt,
        receivers: Array.from(state.receivers.keys()),
        receiverCount: state.receivers.size,
      });
      return;
    }

    if (role === "receiver") {
      pruneDeadSockets();
      const clientId = generateClientId();
      state.receivers.set(clientId, ws);
      state.socketKeyToClientId.set(getSocketKey(ws), clientId);

      sendTo(ws, {
        type: "connected",
        role: "receiver",
        clientId,
        live: state.live,
        broadcasterConnected: !!(state.broadcasterWs && isSocketAlive(state.broadcasterWs)),
        activeScene: state.activeScene,
        startedAt: state.startedAt,
      });

      if (state.broadcasterWs && isSocketAlive(state.broadcasterWs)) {
        sendTo(state.broadcasterWs, {
          type: "receiver_joined",
          clientId,
          receiverCount: state.receivers.size,
        });
      }
      return;
    }

    sendTo(ws, { type: "error", message: "Invalid role" });
    ws.close();
  },

  message(ws, message) {
    let data: any;
    try {
      data = typeof message === "string" ? JSON.parse(message) : message;
    } catch {
      return;
    }

    if (!data || typeof data !== "object" || typeof data.type !== "string") {
      return;
    }

    if (data.type === "ping") {
      sendTo(ws, { type: "pong", time: Date.now() });
      return;
    }

    const { role } = ws.data.query;

    if (role === "broadcaster") {
      if (state.broadcasterKey !== getSocketKey(ws)) return;

      switch (data.type) {
        case "broadcast_started":
          if (!state.live) {
            state.live = true;
            state.startedAt = Date.now();
          }
          if (typeof data.activeScene === "string") {
            state.activeScene = data.activeScene;
          }
          broadcastToReceivers({
            type: "broadcast_started",
            activeScene: state.activeScene,
            startedAt: state.startedAt,
          });
          break;

        case "broadcast_stopped":
          state.live = false;
          state.startedAt = null;
          broadcastToReceivers({ type: "broadcast_stopped" });
          break;

        case "scene_update":
          if (typeof data.activeScene === "string") {
            state.activeScene = data.activeScene;
            broadcastToReceivers({
              type: "scene_update",
              activeScene: state.activeScene,
            });
          }
          break;

        case "webrtc_offer":
        case "webrtc_answer":
        case "webrtc_ice": {
          const targetId = data.targetId;
          if (typeof targetId !== "string" || !targetId) return;
          const targetWs = state.receivers.get(targetId);
          if (!targetWs || !isSocketAlive(targetWs)) {
            if (targetWs) {
              state.receivers.delete(targetId);
              state.socketKeyToClientId.delete(getSocketKey(targetWs));
              sendTo(ws, {
                type: "receiver_left",
                clientId: targetId,
                receiverCount: state.receivers.size,
              });
            }
            return;
          }
          const relayed: Record<string, unknown> = {
            type: data.type,
            fromId: "broadcaster",
            targetId,
          };
          if (data.sdp !== undefined) relayed.sdp = data.sdp;
          if (data.candidate !== undefined) relayed.candidate = data.candidate;
          sendTo(targetWs, relayed);
          break;
        }
      }
      return;
    }

    if (role === "receiver") {
      const clientId = state.socketKeyToClientId.get(getSocketKey(ws));
      if (!clientId) return;

      switch (data.type) {
        case "webrtc_answer":
        case "webrtc_offer":
        case "webrtc_ice":
        case "request_offer": {
          if (!state.broadcasterWs || !isSocketAlive(state.broadcasterWs)) return;
          const relayed: Record<string, unknown> = {
            type: data.type,
            fromId: clientId,
          };
          if (data.sdp !== undefined) relayed.sdp = data.sdp;
          if (data.candidate !== undefined) relayed.candidate = data.candidate;
          sendTo(state.broadcasterWs, relayed);
          break;
        }
      }
    }
  },

  close(ws) {
    const { role } = ws.data.query;

    if (role === "broadcaster" && state.broadcasterKey === getSocketKey(ws)) {
      state.broadcasterWs = null;
      state.broadcasterKey = null;
      if (state.live) {
        state.live = false;
        state.startedAt = null;
        broadcastToReceivers({
          type: "broadcast_stopped",
          reason: "broadcaster_disconnected",
        });
      }
      return;
    }

    if (role === "receiver") {
      const wsKey = getSocketKey(ws);
      const clientId = state.socketKeyToClientId.get(wsKey);
      if (clientId) {
        state.socketKeyToClientId.delete(wsKey);
        const existing = state.receivers.get(clientId);
        if (existing && getSocketKey(existing) === wsKey) {
          state.receivers.delete(clientId);
          if (state.broadcasterWs && isSocketAlive(state.broadcasterWs)) {
            sendTo(state.broadcasterWs, {
              type: "receiver_left",
              clientId,
              receiverCount: state.receivers.size,
            });
          }
        }
      }
    }
  },
});

export const switcherRoutes = new Elysia()
  .use(switcherPublicApi)
  .use(switcherProtectedApi)
  .use(switcherWs);
