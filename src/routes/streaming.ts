/**
 * Streaming Routes — WebSocket-based cross-session remote control.
 *
 * Enables a Controller (mobile/laptop) to remotely control audio playback
 * on multiple Receivers (desktop PCs) in real-time via WebSocket message relay.
 * Supports multiple receivers per room for multi-speaker setups.
 */
import { Elysia, t } from "elysia";
import { authGuard, requireAuth, isValidToken } from "../middleware/auth-guard";
import { getVideoRenditionPath } from "../utils/transcoder";

// ── In-memory streaming state ────────────────────────────────
interface StreamingRoom {
  id: string;
  createdAt: number;
  controllerWs: any | null;
  controllerKey: any | null;
  receivers: Map<any, any>;     // Multiple receivers supported, keyed by socket identity
}

let activeRoom: StreamingRoom | null = null;
const standbyReceivers = new Map<any, any>();

function getSocketKey(ws: any): any {
  return ws?.id ?? ws?.raw ?? ws;
}

function generateRoomId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// ── WebSocket helpers ────────────────────────────────────────
function isSocketAlive(ws: any): boolean {
  if (!ws) return false;
  const state = ws.readyState ?? ws.raw?.readyState;
  if (state === undefined) return typeof ws.send === "function";
  return state === 1; // 1 = OPEN
}

function pruneDeadSockets() {
  for (const [key, receiver] of Array.from(standbyReceivers.entries())) {
    if (!isSocketAlive(receiver)) {
      try { receiver.close(); } catch {}
      standbyReceivers.delete(key);
    }
  }
  if (!activeRoom) return;
  for (const [key, receiver] of Array.from(activeRoom.receivers.entries())) {
    if (!isSocketAlive(receiver)) {
      try { receiver.close(); } catch {}
      activeRoom.receivers.delete(key);
    }
  }
  if (activeRoom.controllerWs && !isSocketAlive(activeRoom.controllerWs)) {
    activeRoom.controllerWs = null;
    activeRoom.controllerKey = null;
  }
}

function sendTo(ws: any, data: object): boolean {
  try {
    if (ws && isSocketAlive(ws)) {
      ws.send(JSON.stringify(data));
      return true;
    }
  } catch {
    // ignore send errors — caller can prune dead socket
  }
  return false;
}

export function broadcastToReceivers(data: object) {
  if (!activeRoom) return;
  pruneDeadSockets();
  for (const [key, receiver] of Array.from(activeRoom.receivers.entries())) {
    if (!sendTo(receiver, data)) {
      activeRoom.receivers.delete(key);
    }
  }
}

export function relayToController(data: object): boolean {
  if (activeRoom?.controllerWs) {
    if (isSocketAlive(activeRoom.controllerWs)) {
      if (sendTo(activeRoom.controllerWs, data)) {
        return true;
      }
    }
    activeRoom.controllerWs = null;
    activeRoom.controllerKey = null;
  }
  return false;
}

export function hasStreamingReceivers(): boolean {
  pruneDeadSockets();
  return standbyReceivers.size > 0 || (activeRoom !== null && activeRoom.receivers.size > 0);
}

export function ensureStreamingRoom(): StreamingRoom {
  pruneDeadSockets();
  if (!activeRoom) {
    activeRoom = {
      id: generateRoomId(),
      createdAt: Date.now(),
      controllerWs: null,
      controllerKey: null,
      receivers: new Map(),
    };
  }

  // Auto-migrate any speaker PCs waiting in the standby pool
  for (const [key, ws] of Array.from(standbyReceivers.entries())) {
    if (isSocketAlive(ws)) {
      activeRoom.receivers.set(key, ws);
      sendTo(ws, {
        type: "room_ready",
        roomId: activeRoom.id,
        role: "receiver",
      });
    }
    standbyReceivers.delete(key);
  }

  return activeRoom;
}

/** Reset streaming state (primarily for tests & clean teardown) */
export function resetStreamingState() {
  for (const ws of standbyReceivers.values()) {
    try { ws.close(); } catch {}
  }
  standbyReceivers.clear();

  if (activeRoom) {
    for (const receiver of activeRoom.receivers.values()) {
      try { receiver.close(); } catch {}
    }
    if (activeRoom.controllerWs) {
      try { activeRoom.controllerWs.close(); } catch {}
    }
    activeRoom = null;
  }
}

// ── Public API (no auth — for receiver page) ────────────────
const streamingPublicApi = new Elysia({ prefix: "/api/streaming" })

  // GET /api/streaming/status — Check streaming state (public)
  .get("/status", () => {
    pruneDeadSockets();
    if (!activeRoom) {
      return {
        active: false,
        standbyCount: standbyReceivers.size,
        receiverCount: standbyReceivers.size,
        controllerConnected: false,
      };
    }
    return {
      active: true,
      roomId: activeRoom.id,
      controllerConnected: !!(activeRoom.controllerWs && isSocketAlive(activeRoom.controllerWs)),
      receiverCount: activeRoom.receivers.size,
      standbyCount: standbyReceivers.size,
    };
  })

  // GET /api/streaming/video-rendition — Dynamic rendition transcoding and streaming
  .get(
    "/video-rendition",
    async ({ query, set }) => {
      const file = query.file;
      const res = query.res || "original";
      if (!file) {
        set.status = 400;
        return { error: "Missing 'file' parameter" };
      }
      const rendition = await getVideoRenditionPath(file, res);
      if (!rendition) {
        set.status = 404;
        return { error: "Video file not found or invalid" };
      }
      set.headers["Accept-Ranges"] = "bytes";
      set.headers["Content-Type"] = rendition.mimeType || "video/mp4";
      return Bun.file(rendition.path);
    },
    {
      query: t.Object({
        file: t.String(),
        res: t.Optional(t.String()),
      }),
    }
  );

// ── Protected API routes (require auth) ──────────────────────
const streamingApi = requireAuth(
  new Elysia({ prefix: "/api/streaming" }).use(authGuard),
  (app) => app

  // POST /api/streaming/enable — Create or get streaming room
  .post("/enable", () => {
    const room = ensureStreamingRoom();
    return {
      success: true,
      roomId: room.id,
      receiverCount: room.receivers.size,
    };
  })

  // POST /api/streaming/disable — Tear down streaming room
  .post("/disable", () => {
    if (activeRoom) {
      // Gracefully move active receivers back to standby pool so they don't disconnect
      for (const [key, receiver] of activeRoom.receivers.entries()) {
        if (isSocketAlive(receiver)) {
          sendTo(receiver, { type: "room_closed", standby: true });
          standbyReceivers.set(key, receiver);
        }
      }
      if (activeRoom.controllerWs) {
        sendTo(activeRoom.controllerWs, { type: "room_closed" });
        try { activeRoom.controllerWs.close(); } catch {}
      }
      activeRoom = null;
    }
    return { success: true };
  })

  // GET /api/streaming/debug — Detailed diagnostics for active room and connections
  .get("/debug", () => {
    pruneDeadSockets();
    if (!activeRoom) {
      return {
        active: false,
        roomId: null,
        controllerConnected: false,
        receiverCount: standbyReceivers.size,
        standbyCount: standbyReceivers.size,
        receivers: Array.from(standbyReceivers.values()).map((r: any, idx: number) => ({
          index: idx + 1,
          readyState: r.readyState ?? r.raw?.readyState ?? 1,
          remoteAddress: r.remoteAddress || "standby",
        })),
        uptimeSeconds: 0,
        serverTime: new Date().toISOString(),
      };
    }
    return {
      active: true,
      roomId: activeRoom.id,
      createdAt: activeRoom.createdAt,
      uptimeSeconds: Math.floor((Date.now() - activeRoom.createdAt) / 1000),
      controllerConnected: !!(activeRoom.controllerWs && isSocketAlive(activeRoom.controllerWs)),
      receiverCount: activeRoom.receivers.size,
      standbyCount: standbyReceivers.size,
      receivers: Array.from(activeRoom.receivers.values()).map((r: any, idx: number) => ({
        index: idx + 1,
        readyState: r.readyState ?? r.raw?.readyState ?? 1,
        remoteAddress: r.remoteAddress || "connected",
      })),
      serverTime: new Date().toISOString(),
    };
  })

  // POST /api/streaming/reset — Forcefully reset room, terminate zombie sockets, clear state
  .post("/reset", () => {
    for (const ws of Array.from(standbyReceivers.values())) {
      try { ws.close(); } catch {}
    }
    standbyReceivers.clear();

    if (activeRoom) {
      for (const receiver of activeRoom.receivers.values()) {
        sendTo(receiver, { type: "room_closed", reason: "reset_requested" });
        try { receiver.close(); } catch {}
      }
      if (activeRoom.controllerWs) {
        sendTo(activeRoom.controllerWs, { type: "room_closed", reason: "reset_requested" });
        try { activeRoom.controllerWs.close(); } catch {}
      }
      activeRoom = null;
    }
    return { success: true, message: "Streaming room and all sessions cleared successfully." };
  })

  // POST /api/streaming/clean-dead — Prune zombie sockets
  .post("/clean-dead", () => {
    pruneDeadSockets();
    return {
      success: true,
      receiverCount: activeRoom ? activeRoom.receivers.size : standbyReceivers.size,
      standbyCount: standbyReceivers.size,
      controllerConnected: !!(activeRoom?.controllerWs && isSocketAlive(activeRoom.controllerWs)),
    };
  })
);

// ── WebSocket route (no auth middleware — uses query token) ──
const streamingWs = new Elysia()
  .ws("/ws/streaming", {
    query: t.Object({
      role: t.String(),
      room: t.Optional(t.String()),
      token: t.Optional(t.String()),
    }),

    async open(ws) {
      const { role, room, token } = ws.data.query;
      const wsKey = getSocketKey(ws);

      // Controller must have valid auth token (query param or secure cookie)
      if (role === "controller") {
        let authToken = token || ws.data.cookie?.session?.value;
        if (authToken && typeof authToken === "string" && authToken.includes("%3A")) {
          try { authToken = decodeURIComponent(authToken); } catch {}
        }
        if (!authToken && (ws.data as any)?.headers) {
          const rawCookie = (ws.data as any).headers?.cookie || (ws.data as any).headers?.get?.("cookie");
          if (rawCookie && typeof rawCookie === "string") {
            const m = rawCookie.match(/(?:^|;\s*)session=([^;]+)/);
            if (m) {
              try { authToken = decodeURIComponent(m[1]); } catch { authToken = m[1]; }
            }
          }
        }

        if (!(await isValidToken(authToken))) {
          sendTo(ws, { type: "error", message: "Unauthorized" });
          ws.close();
          return;
        }

        if (!activeRoom) {
          activeRoom = {
            id: (room && room !== "default" && room !== "auto") ? room : generateRoomId(),
            createdAt: Date.now(),
            controllerWs: null,
            controllerKey: null,
            receivers: new Map(),
          };
        }

        // Migrate any waiting standby receivers into active room
        for (const [key, rWs] of Array.from(standbyReceivers.entries())) {
          if (isSocketAlive(rWs)) {
            activeRoom.receivers.set(key, rWs);
            sendTo(rWs, { type: "room_ready", roomId: activeRoom.id, role: "receiver" });
          }
          standbyReceivers.delete(key);
        }

        const prevController =
          activeRoom.controllerWs && activeRoom.controllerKey !== wsKey
            ? activeRoom.controllerWs
            : null;
        activeRoom.controllerWs = ws;
        activeRoom.controllerKey = wsKey;
        if (prevController) {
          try {
            prevController.close();
          } catch {}
        }
        sendTo(ws, { type: "connected", role: "controller", roomId: activeRoom.id });

        pruneDeadSockets();

        // Notify all existing receivers that Controller is connected!
        for (const receiver of activeRoom.receivers.values()) {
          sendTo(receiver, { type: "peer_connected", role: "controller" });
        }
        // Tell controller how many receivers are connected
        if (activeRoom.receivers.size > 0) {
          sendTo(ws, { type: "peer_connected", role: "receiver", count: activeRoom.receivers.size });
        }

      } else if (role === "receiver") {
        // Receiver connects (no auth required)
        if (activeRoom) {
          activeRoom.receivers.set(wsKey, ws);
          sendTo(ws, { type: "connected", role: "receiver", roomId: activeRoom.id });

          // Notify controller about new receiver
          if (activeRoom.controllerWs && isSocketAlive(activeRoom.controllerWs)) {
            sendTo(activeRoom.controllerWs, {
              type: "peer_connected",
              role: "receiver",
              count: activeRoom.receivers.size,
            });
            sendTo(ws, { type: "peer_connected", role: "controller" });
          }
        } else {
          // No room yet — keep in standby pool so speaker PC remains ready!
          standbyReceivers.set(wsKey, ws);
          sendTo(ws, {
            type: "connected",
            role: "receiver",
            standby: true,
            message: "Standby: Waiting for controller to open streaming room",
          });
        }
      } else {
        sendTo(ws, { type: "error", message: "Invalid role" });
        ws.close();
      }
    },

    message(ws, message) {
      let data: any;
      try {
        data = typeof message === "string" ? JSON.parse(message) : message;
      } catch {
        return;
      }

      if (!data || typeof data !== "object") return;

      if (data.type === "ping") {
        sendTo(ws, { type: "pong", time: Date.now() });
        return;
      }

      if (!activeRoom) return;

      const { role } = ws.data.query;
      const wsKey = getSocketKey(ws);

      if (role === "controller") {
        if (activeRoom.controllerKey !== wsKey) return;
        // Relay commands from Controller → all Receivers
        broadcastToReceivers(data);
      } else if (role === "receiver") {
        if (!activeRoom.receivers.has(wsKey)) return;
        // Relay state updates from Receiver → Controller
        relayToController(data);
      }
    },

    close(ws) {
      const wsKey = getSocketKey(ws);
      standbyReceivers.delete(wsKey);
      if (!activeRoom) return;

      const { role } = ws.data.query;

      if (role === "controller") {
        if (activeRoom.controllerKey === wsKey) {
          activeRoom.controllerWs = null;
          activeRoom.controllerKey = null;
          // Notify all receivers
          broadcastToReceivers({ type: "peer_disconnected", role: "controller" });
        }
      } else if (role === "receiver") {
        const removed = activeRoom.receivers.delete(wsKey);
        // Notify controller
        if (removed && activeRoom.controllerWs) {
          sendTo(activeRoom.controllerWs, {
            type: "peer_disconnected",
            role: "receiver",
            count: activeRoom.receivers.size,
          });
        }
      }
    },
  });

// Combined export
export const streamingRoutes = new Elysia()
  .use(streamingPublicApi)
  .use(streamingApi)
  .use(streamingWs);
