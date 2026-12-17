import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { Elysia } from "elysia";
import { authRoutes } from "../src/routes/auth";
import { switcherRoutes, resetSwitcherState } from "../src/routes/switcher";
import { createSessionToken } from "../src/middleware/auth-guard";

// Helper to collect WebSocket messages cleanly with timeout
class TestWsClient {
  ws: WebSocket;
  private queue: any[] = [];
  private waiters: Array<(msg: any) => void> = [];
  closed = false;
  private closeResolve!: () => void;
  closePromise: Promise<void>;

  constructor(url: string, headers?: Record<string, string>) {
    this.closePromise = new Promise((res) => {
      this.closeResolve = res;
    });
    this.ws = headers
      ? new (WebSocket as any)(url, { headers })
      : new WebSocket(url);

    this.ws.onmessage = (ev) => {
      let data: any = ev.data;
      try {
        data = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data));
      } catch {}
      const waiter = this.waiters.shift();
      if (waiter) {
        waiter(data);
      } else {
        this.queue.push(data);
      }
    };

    this.ws.onclose = () => {
      this.closed = true;
      this.closeResolve();
    };
  }

  nextMessage(timeoutMs = 2000): Promise<any> {
    if (this.queue.length > 0) {
      return Promise.resolve(this.queue.shift());
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(onMsg);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for WS message (${timeoutMs}ms)`));
      }, timeoutMs);
      const onMsg = (msg: any) => {
        clearTimeout(timer);
        resolve(msg);
      };
      this.waiters.push(onMsg);
    });
  }

  async expectNoMessage(waitMs = 150): Promise<void> {
    if (this.queue.length > 0) {
      throw new Error(`Expected no message, but already queued: ${JSON.stringify(this.queue[0])}`);
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(onMsg);
        if (idx >= 0) this.waiters.splice(idx, 1);
        resolve();
      }, waitMs);
      const onMsg = (msg: any) => {
        clearTimeout(timer);
        reject(new Error(`Expected no message, but received: ${JSON.stringify(msg)}`));
      };
      this.waiters.push(onMsg);
    });
  }

  send(obj: object) {
    this.ws.send(JSON.stringify(obj));
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

describe("Switcher REST API & SPA Route", () => {
  const apiApp = new Elysia().use(authRoutes).use(switcherRoutes);
  let sessionCookie = "";

  beforeAll(async () => {
    const res = await apiApp.handle(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "admin", password: "cptw@2468" }),
      })
    );
    const setCookie = res.headers.get("set-cookie") || "";
    const match = setCookie.match(/session=([^;]+)/);
    if (match) sessionCookie = `session=${match[1]}`;
  });

  beforeEach(() => {
    resetSwitcherState();
  });

  it("returns public status from GET /api/switcher/status without auth", async () => {
    const res = await apiApp.handle(new Request("http://localhost/api/switcher/status"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toEqual({
      live: false,
      broadcasterConnected: false,
      receiverCount: 0,
      activeScene: null,
      startedAt: null,
    });
  });

  it("rejects unauthenticated POST /api/switcher/start and /stop", async () => {
    const startRes = await apiApp.handle(
      new Request("http://localhost/api/switcher/start", { method: "POST" })
    );
    expect(startRes.status).toBe(401);

    const stopRes = await apiApp.handle(
      new Request("http://localhost/api/switcher/stop", { method: "POST" })
    );
    expect(stopRes.status).toBe(401);
  });

  it("starts and stops live broadcast state via authenticated REST endpoints", async () => {
    const startRes = await apiApp.handle(
      new Request("http://localhost/api/switcher/start", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({ activeScene: "Presentation + Cam" }),
      })
    );
    expect(startRes.status).toBe(200);
    const startData = await startRes.json();
    expect(startData.success).toBe(true);
    expect(startData.live).toBe(true);
    expect(startData.activeScene).toBe("Presentation + Cam");
    expect(typeof startData.startedAt).toBe("number");

    const statusRes = await apiApp.handle(new Request("http://localhost/api/switcher/status"));
    const statusData = await statusRes.json();
    expect(statusData.live).toBe(true);
    expect(statusData.activeScene).toBe("Presentation + Cam");

    const stopRes = await apiApp.handle(
      new Request("http://localhost/api/switcher/stop", {
        method: "POST",
        headers: { Cookie: sessionCookie },
      })
    );
    expect(stopRes.status).toBe(200);
    const stopData = await stopRes.json();
    expect(stopData.success).toBe(true);
    expect(stopData.live).toBe(false);
    expect(stopData.startedAt).toBeNull();
  });

  it("serves SPA fallback HTML on /switcher", async () => {
    const { app } = await import("../src/index");
    const res = await app.handle(new Request("http://localhost/switcher"));
    expect(res.status).toBe(200);
    const contentType = res.headers.get("content-type") || "";
    expect(contentType).toContain("text/html");
  });
});

describe("Switcher WebSocket Signaling (/ws/switcher)", () => {
  let serverApp: any;
  let baseHttpUrl = "";
  let baseWsUrl = "";
  let validToken = "";

  beforeAll(async () => {
    validToken = await createSessionToken();
    serverApp = new Elysia().use(authRoutes).use(switcherRoutes).listen(0);
    const port = serverApp.server?.port;
    baseHttpUrl = `http://127.0.0.1:${port}`;
    baseWsUrl = `ws://127.0.0.1:${port}`;
  });

  afterAll(() => {
    resetSwitcherState();
    try {
      serverApp.stop();
    } catch {}
  });

  beforeEach(() => {
    resetSwitcherState();
  });

  it("rejects unauthorized broadcaster and invalid roles", async () => {
    const unauth = new TestWsClient(`${baseWsUrl}/ws/switcher?role=broadcaster`);
    const errMsg = await unauth.nextMessage();
    expect(errMsg).toEqual({ type: "error", message: "Unauthorized" });
    await unauth.closePromise;
    expect(unauth.closed).toBe(true);

    const badRole = new TestWsClient(`${baseWsUrl}/ws/switcher?role=invalid`);
    const roleErr = await badRole.nextMessage();
    expect(roleErr).toEqual({ type: "error", message: "Invalid role" });
    await badRole.closePromise;
    expect(badRole.closed).toBe(true);
  });

  it("authenticates broadcaster via cookie header", async () => {
    const broadcaster = new TestWsClient(`${baseWsUrl}/ws/switcher?role=broadcaster`, {
      Cookie: `session=${encodeURIComponent(validToken)}`,
    });
    const connected = await broadcaster.nextMessage();
    expect(connected.type).toBe("connected");
    expect(connected.role).toBe("broadcaster");
    expect(connected.live).toBe(false);
    expect(connected.receivers).toEqual([]);
    broadcaster.close();
    await broadcaster.closePromise;
  });

  it("assigns unique clientIds, relays targeted WebRTC signaling, and handles scene/broadcast events", async () => {
    const broadcaster = new TestWsClient(
      `${baseWsUrl}/ws/switcher?role=broadcaster&token=${encodeURIComponent(validToken)}`
    );
    const bConn = await broadcaster.nextMessage();
    expect(bConn.type).toBe("connected");
    expect(bConn.role).toBe("broadcaster");

    // Connect two receivers
    const rx1 = new TestWsClient(`${baseWsUrl}/ws/switcher?role=receiver`);
    const rx1Conn = await rx1.nextMessage();
    expect(rx1Conn.type).toBe("connected");
    expect(rx1Conn.role).toBe("receiver");
    expect(typeof rx1Conn.clientId).toBe("string");
    expect(rx1Conn.broadcasterConnected).toBe(true);

    const join1 = await broadcaster.nextMessage();
    expect(join1).toEqual({
      type: "receiver_joined",
      clientId: rx1Conn.clientId,
      receiverCount: 1,
    });

    const rx2 = new TestWsClient(`${baseWsUrl}/ws/switcher?role=receiver`);
    const rx2Conn = await rx2.nextMessage();
    expect(rx2Conn.type).toBe("connected");
    expect(rx2Conn.clientId).not.toBe(rx1Conn.clientId);

    const join2 = await broadcaster.nextMessage();
    expect(join2).toEqual({
      type: "receiver_joined",
      clientId: rx2Conn.clientId,
      receiverCount: 2,
    });

    // Status reflects connected broadcaster and 2 receivers
    const statusRes = await fetch(`${baseHttpUrl}/api/switcher/status`);
    const status = await statusRes.json();
    expect(status.broadcasterConnected).toBe(true);
    expect(status.receiverCount).toBe(2);
    expect(status.live).toBe(false);

    // Broadcaster starts broadcast via WS
    broadcaster.send({ type: "broadcast_started", activeScene: "Screen Share" });
    const rx1Start = await rx1.nextMessage();
    const rx2Start = await rx2.nextMessage();
    expect(rx1Start.type).toBe("broadcast_started");
    expect(rx1Start.activeScene).toBe("Screen Share");
    expect(typeof rx1Start.startedAt).toBe("number");
    expect(rx2Start.type).toBe("broadcast_started");

    // Targeted WebRTC offer to rx1 only
    const fakeOffer = { type: "offer", sdp: "v=0\r\nfake-offer" };
    broadcaster.send({ type: "webrtc_offer", targetId: rx1Conn.clientId, sdp: fakeOffer });

    const rx1Offer = await rx1.nextMessage();
    expect(rx1Offer).toEqual({
      type: "webrtc_offer",
      fromId: "broadcaster",
      targetId: rx1Conn.clientId,
      sdp: fakeOffer,
    });
    await rx2.expectNoMessage(100);

    // rx1 replies with answer (even if it tries to spoof fromId, server enforces its real clientId)
    const fakeAnswer = { type: "answer", sdp: "v=0\r\nfake-answer" };
    rx1.send({ type: "webrtc_answer", fromId: "spoofed_id", sdp: fakeAnswer });
    const bAnswer = await broadcaster.nextMessage();
    expect(bAnswer).toEqual({
      type: "webrtc_answer",
      fromId: rx1Conn.clientId,
      sdp: fakeAnswer,
    });

    // Bidirectional ICE relay
    const iceFromBroadcaster = { candidate: "candidate:1 1 UDP 1234 127.0.0.1 5000 typ host" };
    broadcaster.send({ type: "webrtc_ice", targetId: rx2Conn.clientId, candidate: iceFromBroadcaster });
    const rx2Ice = await rx2.nextMessage();
    expect(rx2Ice).toEqual({
      type: "webrtc_ice",
      fromId: "broadcaster",
      targetId: rx2Conn.clientId,
      candidate: iceFromBroadcaster,
    });

    const iceFromRx2 = { candidate: "candidate:2 1 UDP 1234 127.0.0.1 5001 typ host" };
    rx2.send({ type: "webrtc_ice", candidate: iceFromRx2 });
    const bIce = await broadcaster.nextMessage();
    expect(bIce).toEqual({
      type: "webrtc_ice",
      fromId: rx2Conn.clientId,
      candidate: iceFromRx2,
    });

    // Scene update broadcast
    broadcaster.send({ type: "scene_update", activeScene: "Camera Only" });
    expect(await rx1.nextMessage()).toEqual({ type: "scene_update", activeScene: "Camera Only" });
    expect(await rx2.nextMessage()).toEqual({ type: "scene_update", activeScene: "Camera Only" });

    // Ping / pong
    rx1.send({ type: "ping" });
    const pong = await rx1.nextMessage();
    expect(pong.type).toBe("pong");
    expect(typeof pong.time).toBe("number");

    // rx1 disconnects -> broadcaster notified with receiver_left
    rx1.close();
    await rx1.closePromise;
    const left1 = await broadcaster.nextMessage();
    expect(left1).toEqual({
      type: "receiver_left",
      clientId: rx1Conn.clientId,
      receiverCount: 1,
    });

    // Broadcaster disconnects while live -> auto-stops broadcast and notifies rx2
    broadcaster.close();
    await broadcaster.closePromise;
    const stopMsg = await rx2.nextMessage();
    expect(stopMsg).toEqual({
      type: "broadcast_stopped",
      reason: "broadcaster_disconnected",
    });

    const afterStatus = await (await fetch(`${baseHttpUrl}/api/switcher/status`)).json();
    expect(afterStatus.live).toBe(false);
    expect(afterStatus.broadcasterConnected).toBe(false);
    expect(afterStatus.receiverCount).toBe(1);

    rx2.close();
    await rx2.closePromise;
  });

  it("handles broadcaster replacement gracefully without dropping new broadcaster", async () => {
    const b1 = new TestWsClient(
      `${baseWsUrl}/ws/switcher?role=broadcaster&token=${encodeURIComponent(validToken)}`
    );
    await b1.nextMessage();

    const b2 = new TestWsClient(
      `${baseWsUrl}/ws/switcher?role=broadcaster&token=${encodeURIComponent(validToken)}`
    );
    const b2Conn = await b2.nextMessage();
    expect(b2Conn.type).toBe("connected");

    const replacedMsg = await b1.nextMessage();
    expect(replacedMsg.type).toBe("replaced");
    await b1.closePromise;

    // Wait briefly for close handler to settle, then verify b2 is still active broadcaster
    await new Promise((r) => setTimeout(r, 50));
    const status = await (await fetch(`${baseHttpUrl}/api/switcher/status`)).json();
    expect(status.broadcasterConnected).toBe(true);

    b2.close();
    await b2.closePromise;
  });
});

describe("Stream Receiver Live Switcher UI Integration", () => {
  it("contains live switcher video, audio, pure-video, and autoplay unmute prompt elements in stream.html", async () => {
    const html = await Bun.file("public/stream.html").text();
    expect(html).toContain('id="switcher-live-container"');
    expect(html).toContain('id="switcher-video"');
    expect(html).toContain('id="switcher-video-pure"');
    expect(html).toContain('id="switcher-audio"');
    expect(html).toContain('id="switcher-audio-banner"');
    expect(html).toContain('id="switcher-unmute-prompt"');
    expect(html).toContain('id="btn-switcher-fullscreen"');
  });

  it("connects to /ws/switcher?role=receiver and handles WebRTC signaling & modes in stream-receiver.js", async () => {
    const js = await Bun.file("public/js/stream-receiver.js").text();
    expect(js).toContain("/ws/switcher?role=receiver");
    expect(js).toContain("webrtc_offer");
    expect(js).toContain("webrtc_answer");
    expect(js).toContain("webrtc_ice");
    expect(js).toContain("broadcast_started");
    expect(js).toContain("broadcast_stopped");
    expect(js).toContain("scene_update");
    expect(js).toContain("unmuteSwitcher");
    expect(js).toContain("switcher-video-pure");
    expect(js).toContain("switcher-audio");
  });
});
