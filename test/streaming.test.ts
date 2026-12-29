import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { Elysia } from "elysia";
import { authRoutes } from "../src/routes/auth";
import { streamingRoutes, resetStreamingState } from "../src/routes/streaming";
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

async function waitForStatus(
  baseHttpUrl: string,
  predicate: (status: any) => boolean,
  timeoutMs = 2000
): Promise<any> {
  const deadline = Date.now() + timeoutMs;
  let last: any;
  while (Date.now() < deadline) {
    const res = await fetch(`${baseHttpUrl}/api/streaming/status`);
    last = await res.json();
    if (predicate(last)) return last;
    await Bun.sleep(20);
  }
  throw new Error(`Timed out waiting for status predicate; last=${JSON.stringify(last)}`);
}

describe("Streaming WebSocket Lifecycle (/ws/streaming)", () => {
  let serverApp: any;
  let baseHttpUrl = "";
  let baseWsUrl = "";
  let validToken = "";
  let sessionCookie = "";

  beforeAll(async () => {
    validToken = await createSessionToken();
    sessionCookie = `session=${encodeURIComponent(validToken)}`;
    serverApp = new Elysia().use(authRoutes).use(streamingRoutes).listen(0);
    const port = serverApp.server?.port;
    baseHttpUrl = `http://127.0.0.1:${port}`;
    baseWsUrl = `ws://127.0.0.1:${port}`;
  });

  afterAll(() => {
    resetStreamingState();
    try {
      serverApp.stop();
    } catch {}
  });

  beforeEach(() => {
    resetStreamingState();
  });

  it("decrements active receiver count on disconnect (2 -> 1 -> 0)", async () => {
    const controller = new TestWsClient(
      `${baseWsUrl}/ws/streaming?role=controller&token=${encodeURIComponent(validToken)}`
    );
    const cConn = await controller.nextMessage();
    expect(cConn.type).toBe("connected");
    expect(cConn.role).toBe("controller");

    const rx1 = new TestWsClient(`${baseWsUrl}/ws/streaming?role=receiver`);
    expect((await rx1.nextMessage()).type).toBe("connected");
    expect((await rx1.nextMessage())).toEqual({ type: "peer_connected", role: "controller" });
    expect(await controller.nextMessage()).toEqual({
      type: "peer_connected",
      role: "receiver",
      count: 1,
    });

    const rx2 = new TestWsClient(`${baseWsUrl}/ws/streaming?role=receiver`);
    expect((await rx2.nextMessage()).type).toBe("connected");
    expect((await rx2.nextMessage())).toEqual({ type: "peer_connected", role: "controller" });
    expect(await controller.nextMessage()).toEqual({
      type: "peer_connected",
      role: "receiver",
      count: 2,
    });

    rx1.close();
    await rx1.closePromise;
    expect(await controller.nextMessage()).toEqual({
      type: "peer_disconnected",
      role: "receiver",
      count: 1,
    });
    const status1 = await waitForStatus(baseHttpUrl, (s) => s.receiverCount === 1);
    expect(status1.receiverCount).toBe(1);

    rx2.close();
    await rx2.closePromise;
    expect(await controller.nextMessage()).toEqual({
      type: "peer_disconnected",
      role: "receiver",
      count: 0,
    });
    const status0 = await waitForStatus(baseHttpUrl, (s) => s.receiverCount === 0);
    expect(status0.receiverCount).toBe(0);

    controller.close();
    await controller.closePromise;
  });

  it("clears controllerConnected and broadcasts peer_disconnected on controller close", async () => {
    const controller = new TestWsClient(
      `${baseWsUrl}/ws/streaming?role=controller&token=${encodeURIComponent(validToken)}`
    );
    expect((await controller.nextMessage()).type).toBe("connected");

    const rx = new TestWsClient(`${baseWsUrl}/ws/streaming?role=receiver`);
    expect((await rx.nextMessage()).type).toBe("connected");
    expect(await rx.nextMessage()).toEqual({ type: "peer_connected", role: "controller" });
    expect(await controller.nextMessage()).toEqual({
      type: "peer_connected",
      role: "receiver",
      count: 1,
    });

    const statusBefore = await waitForStatus(baseHttpUrl, (s) => s.controllerConnected === true);
    expect(statusBefore.controllerConnected).toBe(true);

    controller.close();
    await controller.closePromise;

    expect(await rx.nextMessage()).toEqual({
      type: "peer_disconnected",
      role: "controller",
    });

    const statusAfter = await waitForStatus(baseHttpUrl, (s) => s.controllerConnected === false);
    expect(statusAfter.controllerConnected).toBe(false);
    expect(statusAfter.receiverCount).toBe(1);

    rx.close();
    await rx.closePromise;
  });

  it("ignores stale controller close and messages after controller replacement", async () => {
    const c1 = new TestWsClient(
      `${baseWsUrl}/ws/streaming?role=controller&token=${encodeURIComponent(validToken)}`
    );
    expect((await c1.nextMessage()).type).toBe("connected");

    const rx = new TestWsClient(`${baseWsUrl}/ws/streaming?role=receiver`);
    expect((await rx.nextMessage()).type).toBe("connected");
    expect(await rx.nextMessage()).toEqual({ type: "peer_connected", role: "controller" });
    expect(await c1.nextMessage()).toEqual({
      type: "peer_connected",
      role: "receiver",
      count: 1,
    });

    // Second controller replaces c1
    const c2 = new TestWsClient(
      `${baseWsUrl}/ws/streaming?role=controller&token=${encodeURIComponent(validToken)}`
    );
    expect((await c2.nextMessage()).type).toBe("connected");
    expect(await c2.nextMessage()).toEqual({
      type: "peer_connected",
      role: "receiver",
      count: 1,
    });
    expect(await rx.nextMessage()).toEqual({
      type: "peer_connected",
      role: "controller",
    });

    // c1 may send a stale command before its close completes; must be ignored
    try {
      c1.send({ type: "cmd", action: "stale_from_c1" });
    } catch {}
    await c1.closePromise;
    expect(c1.closed).toBe(true);

    // Must not receive peer_disconnected or stale command
    await rx.expectNoMessage(150);

    const status = await waitForStatus(baseHttpUrl, (s) => s.controllerConnected === true);
    expect(status.controllerConnected).toBe(true);
    expect(status.receiverCount).toBe(1);

    // c2 continues relaying commands to receiver
    c2.send({ type: "cmd", action: "play_from_c2" });
    expect(await rx.nextMessage()).toEqual({ type: "cmd", action: "play_from_c2" });

    c2.close();
    rx.close();
    await Promise.all([c2.closePromise, rx.closePromise]);
  });

  it("removes standby receiver on disconnect and returns valid debug entries", async () => {
    const rx = new TestWsClient(`${baseWsUrl}/ws/streaming?role=receiver`);
    const conn = await rx.nextMessage();
    expect(conn.type).toBe("connected");
    expect(conn.standby).toBe(true);

    const standbyStatus = await waitForStatus(baseHttpUrl, (s) => s.standbyCount === 1);
    expect(standbyStatus.active).toBe(false);
    expect(standbyStatus.standbyCount).toBe(1);
    expect(standbyStatus.receiverCount).toBe(1);

    // Verify /api/streaming/debug returns valid objects (not [key, ws] tuples) in standby mode
    const debugStandbyRes = await fetch(`${baseHttpUrl}/api/streaming/debug`, {
      headers: { Cookie: sessionCookie },
    });
    expect(debugStandbyRes.status).toBe(200);
    const debugStandby = await debugStandbyRes.json();
    expect(debugStandby.active).toBe(false);
    expect(debugStandby.standbyCount).toBe(1);
    expect(debugStandby.receivers).toHaveLength(1);
    expect(debugStandby.receivers[0].index).toBe(1);
    expect(debugStandby.receivers[0].readyState).toBe(1);
    expect(typeof debugStandby.receivers[0].remoteAddress).toBe("string");

    // Standby disconnect removes it immediately
    rx.close();
    await rx.closePromise;
    const afterStandbyClose = await waitForStatus(
      baseHttpUrl,
      (s) => s.standbyCount === 0 && s.receiverCount === 0
    );
    expect(afterStandbyClose.standbyCount).toBe(0);
    expect(afterStandbyClose.receiverCount).toBe(0);

    // Connect another standby receiver and migrate into an active room via controller
    const rx2 = new TestWsClient(`${baseWsUrl}/ws/streaming?role=receiver`);
    expect((await rx2.nextMessage()).standby).toBe(true);

    const controller = new TestWsClient(
      `${baseWsUrl}/ws/streaming?role=controller&token=${encodeURIComponent(validToken)}`
    );
    expect((await controller.nextMessage()).type).toBe("connected");
    expect((await rx2.nextMessage()).type).toBe("room_ready");
    expect(await rx2.nextMessage()).toEqual({ type: "peer_connected", role: "controller" });
    expect(await controller.nextMessage()).toEqual({
      type: "peer_connected",
      role: "receiver",
      count: 1,
    });

    // Verify /api/streaming/debug returns valid objects in active room mode
    const debugActiveRes = await fetch(`${baseHttpUrl}/api/streaming/debug`, {
      headers: { Cookie: sessionCookie },
    });
    expect(debugActiveRes.status).toBe(200);
    const debugActive = await debugActiveRes.json();
    expect(debugActive.active).toBe(true);
    expect(debugActive.receiverCount).toBe(1);
    expect(debugActive.standbyCount).toBe(0);
    expect(debugActive.receivers).toHaveLength(1);
    expect(debugActive.receivers[0].index).toBe(1);
    expect(debugActive.receivers[0].readyState).toBe(1);
    expect(typeof debugActive.receivers[0].remoteAddress).toBe("string");

    controller.close();
    rx2.close();
    await Promise.all([controller.closePromise, rx2.closePromise]);
  });

  it("handles malformed percent-encoding in Cookie header without throwing URIError", async () => {
    const controller = new TestWsClient(`${baseWsUrl}/ws/streaming?role=controller`, {
      Cookie: "session=%E0%A4%A",
    });
    const msg = await controller.nextMessage();
    expect(msg).toEqual({ type: "error", message: "Unauthorized" });
    await controller.closePromise;
    expect(controller.closed).toBe(true);
  });
});
