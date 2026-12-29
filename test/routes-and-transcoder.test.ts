import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { Elysia } from "elysia";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { authRoutes } from "../src/routes/auth";
import { settingsRoutes } from "../src/routes/settings";
import { schedulerRoutes } from "../src/routes/scheduler";
import { fileRoutes } from "../src/routes/files";
import {
  SETTINGS_FILE,
  SCHEDULES_FILE,
  UPLOADS_DIR,
  createFolder,
  deleteFile,
  deleteFolder,
  hasReservedCacheSegment,
  listFiles,
  moveFile,
  sanitizeFilePath,
  sanitizeFolderName,
  saveUploadedFile,
  type AppSettings,
  type ScheduleJob,
} from "../src/utils/storage";
import {
  RENDITIONS_CACHE_DIR,
  THUMBNAILS_CACHE_DIR,
  getVideoRenditionPath,
  getVideoThumbnailPath,
} from "../src/utils/transcoder";
import {
  clearFiredHistory,
  startSchedulerDaemon,
  stopSchedulerDaemon,
} from "../src/services/scheduler-daemon";
import { createSessionToken } from "../src/middleware/auth-guard";

const VALID_USER = process.env.APP_USER ?? "admin";
const VALID_PASS = process.env.APP_PASS ?? "cptw@2468";
const HAS_FFMPEG = Boolean(Bun.which("ffmpeg"));

const testApp = new Elysia()
  .use(authRoutes)
  .use(settingsRoutes)
  .use(schedulerRoutes)
  .use(fileRoutes);

let rawSettingsSnapshot: string | null = null;
let rawSchedulesSnapshot: string | null = null;
let sessionCookie = "";
const cleanupPaths = new Set<string>();

function removeTrackedFiles(): void {
  for (const filePath of cleanupPaths) {
    rmSync(filePath, { force: true });
    cleanupPaths.delete(filePath);
  }
}

function restoreRawFile(filePath: string, snapshot: string | null): void {
  if (snapshot === null) {
    rmSync(filePath, { force: true });
  } else {
    writeFileSync(filePath, snapshot, "utf-8");
  }
}

function loginRequest(
  username: string,
  password: string,
  headers: Record<string, string> = {}
): Request {
  return new Request("http://localhost/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ username, password }),
  });
}

beforeAll(async () => {
  // Snapshot exact raw pre-test state before any route touches data/
  rawSettingsSnapshot = existsSync(SETTINGS_FILE)
    ? readFileSync(SETTINGS_FILE, "utf-8")
    : null;
  rawSchedulesSnapshot = existsSync(SCHEDULES_FILE)
    ? readFileSync(SCHEDULES_FILE, "utf-8")
    : null;

  mkdirSync(UPLOADS_DIR, { recursive: true });
  const token = await createSessionToken();
  sessionCookie = `session=${token}`;
});

afterAll(() => {
  stopSchedulerDaemon();
  clearFiredHistory();
  removeTrackedFiles();
  restoreRawFile(SETTINGS_FILE, rawSettingsSnapshot);
  restoreRawFile(SCHEDULES_FILE, rawSchedulesSnapshot);
});

describe("Auth Routes", () => {
  it("reports unauthenticated on GET /api/auth/check without cookie", async () => {
    const res = await testApp.handle(
      new Request("http://localhost/api/auth/check")
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      authenticated: boolean;
      token: string | null;
    };
    expect(data).toEqual({ authenticated: false, token: null });
  });

  it("reports authenticated with token after login and clears cookie on logout", async () => {
    const loginRes = await testApp.handle(
      loginRequest(VALID_USER, VALID_PASS, {
        "X-Forwarded-For": "198.51.100.20",
      })
    );
    expect(loginRes.status).toBe(200);
    const loginData = (await loginRes.json()) as {
      success: boolean;
      token: string;
    };
    expect(loginData.success).toBe(true);
    expect(typeof loginData.token).toBe("string");

    const checkRes = await testApp.handle(
      new Request("http://localhost/api/auth/check", {
        headers: { Cookie: `session=${loginData.token}` },
      })
    );
    expect(checkRes.status).toBe(200);
    const checkData = (await checkRes.json()) as {
      authenticated: boolean;
      token: string | null;
    };
    expect(checkData).toEqual({
      authenticated: true,
      token: loginData.token,
    });

    const logoutRes = await testApp.handle(
      new Request("http://localhost/api/auth/logout", {
        method: "POST",
        headers: { Cookie: `session=${loginData.token}` },
      })
    );
    expect(logoutRes.status).toBe(200);
    const logoutData = (await logoutRes.json()) as {
      success: boolean;
      message: string;
    };
    expect(logoutData).toEqual({ success: true, message: "Logged out" });

    const setCookie = logoutRes.headers.get("set-cookie") ?? "";
    expect(setCookie.toLowerCase()).toContain("session=");
    expect(
      setCookie.toLowerCase().includes("max-age=0") ||
        setCookie.toLowerCase().includes("expires=") ||
        setCookie.includes("session=;")
    ).toBe(true);
  });

  it("locks out after 5 failed attempts on dedicated X-Forwarded-For IP (429)", async () => {
    const ipHeader = { "X-Forwarded-For": "198.51.100.21, 10.0.0.1" };
    for (let i = 0; i < 5; i++) {
      const res = await testApp.handle(
        loginRequest(VALID_USER, "wrong-pass", ipHeader)
      );
      expect(res.status).toBe(401);
    }

    const blockedRes = await testApp.handle(
      loginRequest(VALID_USER, "wrong-pass", ipHeader)
    );
    expect(blockedRes.status).toBe(429);
    const blockedData = (await blockedRes.json()) as {
      success: boolean;
      message: string;
    };
    expect(blockedData.success).toBe(false);
    expect(blockedData.message).toContain("Too many login attempts");
  });

  it("resets rate limit counter after a valid login before lockout threshold", async () => {
    const ipHeader = { "X-Forwarded-For": "198.51.100.22" };
    for (let i = 0; i < 4; i++) {
      const res = await testApp.handle(
        loginRequest(VALID_USER, "wrong-pass", ipHeader)
      );
      expect(res.status).toBe(401);
    }

    const okRes = await testApp.handle(
      loginRequest(VALID_USER, VALID_PASS, ipHeader)
    );
    expect(okRes.status).toBe(200);

    // Counter should have been cleared on success
    for (let i = 0; i < 2; i++) {
      const res = await testApp.handle(
        loginRequest(VALID_USER, "wrong-pass", ipHeader)
      );
      expect(res.status).toBe(401);
    }
  });

  it("tracks rate limiting via X-Real-IP fallback header", async () => {
    const ipHeader = { "X-Real-IP": "198.51.100.23" };
    for (let i = 0; i < 5; i++) {
      const res = await testApp.handle(
        loginRequest(VALID_USER, "wrong-pass", ipHeader)
      );
      expect(res.status).toBe(401);
    }

    const blockedRes = await testApp.handle(
      loginRequest(VALID_USER, "wrong-pass", ipHeader)
    );
    expect(blockedRes.status).toBe(429);
  });
});

describe("Settings Routes", () => {
  it("rejects unauthenticated GET and POST /api/settings with 401", async () => {
    const getRes = await testApp.handle(
      new Request("http://localhost/api/settings")
    );
    expect(getRes.status).toBe(401);

    const postRes = await testApp.handle(
      new Request("http://localhost/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          defaultVolume: 0.7,
          fadeDuration: 2,
          duckVolume: 0.1,
          duckDuration: 250,
          ytQuality: "1",
          warnOnClose: false,
          autoAdvance: true,
        }),
      })
    );
    expect(postRes.status).toBe(401);
  });

  it("persists and returns valid settings including autoAdvance", async () => {
    const payload: AppSettings = {
      defaultVolume: 0.65,
      fadeDuration: 2.5,
      duckVolume: 0.2,
      duckDuration: 400,
      ytQuality: "1",
      warnOnClose: false,
      autoAdvance: true,
    };

    const postRes = await testApp.handle(
      new Request("http://localhost/api/settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify(payload),
      })
    );
    expect(postRes.status).toBe(200);
    expect(await postRes.json()).toEqual({ success: true });

    const getRes = await testApp.handle(
      new Request("http://localhost/api/settings", {
        headers: { Cookie: sessionCookie },
      })
    );
    expect(getRes.status).toBe(200);
    const saved = (await getRes.json()) as AppSettings;
    expect(saved).toEqual(payload);
  });

  it("returns 422 for invalid settings payload types", async () => {
    const res = await testApp.handle(
      new Request("http://localhost/api/settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({
          defaultVolume: "loud",
          fadeDuration: 1.5,
          duckVolume: 0.12,
          duckDuration: 300,
          ytQuality: "0",
          warnOnClose: "yes",
        }),
      })
    );
    expect(res.status).toBe(422);
  });
});

describe("Scheduler Routes & Daemon", () => {
  it("returns 404 on PUT, DELETE, and PATCH toggle for nonexistent schedule", async () => {
    const putRes = await testApp.handle(
      new Request("http://localhost/api/scheduler/nonexistent-id", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({ name: "Updated" }),
      })
    );
    expect(putRes.status).toBe(404);

    const deleteRes = await testApp.handle(
      new Request("http://localhost/api/scheduler/nonexistent-id", {
        method: "DELETE",
        headers: { Cookie: sessionCookie },
      })
    );
    expect(deleteRes.status).toBe(404);

    const toggleRes = await testApp.handle(
      new Request("http://localhost/api/scheduler/nonexistent-id/toggle", {
        method: "PATCH",
        headers: { Cookie: sessionCookie },
      })
    );
    expect(toggleRes.status).toBe(404);
  });

  it("clears irrelevant fields when switching schedule type via PUT", async () => {
    const createRes = await testApp.handle(
      new Request("http://localhost/api/scheduler", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({
          name: "Weekly Bell",
          type: "weekly",
          time: "08:00",
          days: ["mon", "wed"],
          filename: "bell.mp3",
          volume: 90,
          loop: 1,
        }),
      })
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as {
      success: boolean;
      job: ScheduleJob;
    };
    const jobId = created.job.id;
    expect(created.job.days).toEqual(["mon", "wed"]);

    const toOnceRes = await testApp.handle(
      new Request(`http://localhost/api/scheduler/${jobId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({
          type: "once",
          date: "2026-12-31",
        }),
      })
    );
    expect(toOnceRes.status).toBe(200);
    const onceData = (await toOnceRes.json()) as {
      success: boolean;
      job: ScheduleJob;
    };
    expect(onceData.job.type).toBe("once");
    expect(onceData.job.date).toBe("2026-12-31");
    expect(onceData.job.days).toBeUndefined();

    const toDailyRes = await testApp.handle(
      new Request(`http://localhost/api/scheduler/${jobId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({ type: "daily" }),
      })
    );
    expect(toDailyRes.status).toBe(200);
    const dailyData = (await toDailyRes.json()) as {
      success: boolean;
      job: ScheduleJob;
    };
    expect(dailyData.job.type).toBe("daily");
    expect(dailyData.job.date).toBeUndefined();
    expect(dailyData.job.days).toBeUndefined();

    const delRes = await testApp.handle(
      new Request(`http://localhost/api/scheduler/${jobId}`, {
        method: "DELETE",
        headers: { Cookie: sessionCookie },
      })
    );
    expect(delRes.status).toBe(200);
  });

  it("imports valid schedules with defaults and merges with existing list", async () => {
    const beforeRes = await testApp.handle(
      new Request("http://localhost/api/scheduler", {
        headers: { Cookie: sessionCookie },
      })
    );
    const beforeData = (await beforeRes.json()) as { schedules: ScheduleJob[] };
    const beforeCount = beforeData.schedules.length;

    const payload = [
      {
        id: "legacy-id-1",
        name: "Morning Anthem",
        type: "weekly",
        time: "08:00",
        days: ["mon", "fri"],
        filename: "anthem.mp3",
        volume: 95,
        loop: 2,
        enabled: false,
      },
      {},
    ];

    const formData = new FormData();
    formData.append(
      "file",
      new File([JSON.stringify(payload)], "schedules.json", {
        type: "application/json",
      })
    );

    const importRes = await testApp.handle(
      new Request("http://localhost/api/scheduler/import", {
        method: "POST",
        headers: { Cookie: sessionCookie },
        body: formData,
      })
    );
    expect(importRes.status).toBe(200);
    const importData = (await importRes.json()) as {
      success: boolean;
      imported: number;
      total: number;
    };
    expect(importData).toEqual({
      success: true,
      imported: 2,
      total: beforeCount + 2,
    });

    const afterRes = await testApp.handle(
      new Request("http://localhost/api/scheduler", {
        headers: { Cookie: sessionCookie },
      })
    );
    const afterData = (await afterRes.json()) as { schedules: ScheduleJob[] };
    const added = afterData.schedules.slice(beforeCount);
    expect(added.length).toBe(2);

    expect(added[0].id).not.toBe("legacy-id-1");
    expect(added[0].name).toBe("Morning Anthem");
    expect(added[0].type).toBe("weekly");
    expect(added[0].time).toBe("08:00");
    expect(added[0].days).toEqual(["mon", "fri"]);
    expect(added[0].filename).toBe("anthem.mp3");
    expect(added[0].volume).toBe(95);
    expect(added[0].loop).toBe(2);
    expect(added[0].enabled).toBe(false);

    expect(typeof added[1].id).toBe("string");
    expect(added[1].name).toBe("Imported");
    expect(added[1].type).toBe("daily");
    expect(added[1].time).toBe("07:50");
    expect(added[1].filename).toBe("");
    expect(added[1].volume).toBe(80);
    expect(added[1].loop).toBe(1);
    expect(added[1].enabled).toBe(true);
  });

  it("rejects non-array JSON and malformed JSON on POST /api/scheduler/import", async () => {
    const nonArrayForm = new FormData();
    nonArrayForm.append(
      "file",
      new File(['{"a":1}'], "bad-object.json", { type: "application/json" })
    );
    const nonArrayRes = await testApp.handle(
      new Request("http://localhost/api/scheduler/import", {
        method: "POST",
        headers: { Cookie: sessionCookie },
        body: nonArrayForm,
      })
    );
    expect(nonArrayRes.status).toBe(400);
    const nonArrayData = (await nonArrayRes.json()) as { error: string };
    expect(nonArrayData.error).toContain("JSON array");

    const malformedForm = new FormData();
    malformedForm.append(
      "file",
      new File(["{bad"], "malformed.json", { type: "application/json" })
    );
    const malformedRes = await testApp.handle(
      new Request("http://localhost/api/scheduler/import", {
        method: "POST",
        headers: { Cookie: sessionCookie },
        body: malformedForm,
      })
    );
    expect(malformedRes.status).toBe(400);
    const malformedData = (await malformedRes.json()) as { error: string };
    expect(malformedData.error).toContain("Failed to parse JSON");
  });

  it("starts scheduler daemon idempotently and stops cleanly", () => {
    try {
      startSchedulerDaemon(60_000);
      // Second call while active should be a no-op without throwing
      startSchedulerDaemon(60_000);
    } finally {
      stopSchedulerDaemon();
    }
    // Stopping when already stopped is also safe
    stopSchedulerDaemon();
  });
});

describe("Files Routes & Transcoder", () => {
  it("handles upload validation errors and multi-file FormData uploads", async () => {
    const nullRes = await testApp.handle(
      new Request("http://localhost/api/files/upload", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({ file: null }),
      })
    );
    expect(nullRes.status).toBe(400);
    expect(await nullRes.json()).toEqual({ error: "No file provided" });

    const invalidPayloadRes = await testApp.handle(
      new Request("http://localhost/api/files/upload", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({ file: { bad: true } }),
      })
    );
    expect(invalidPayloadRes.status).toBe(400);
    expect(await invalidPayloadRes.json()).toEqual({
      error: "Invalid file payload",
    });

    const badExtForm = new FormData();
    badExtForm.append("file", new File(["data"], "bad.exe"));
    const badExtRes = await testApp.handle(
      new Request("http://localhost/api/files/upload", {
        method: "POST",
        headers: { Cookie: sessionCookie },
        body: badExtForm,
      })
    );
    expect(badExtRes.status).toBe(400);
    const badExtData = (await badExtRes.json()) as { error: string };
    expect(badExtData.error).toContain("File type not allowed");

    const nameA = "__rt_a.mp3";
    const nameB = "__rt_b.wav";
    const expectedA = "rt_a.mp3";
    const expectedB = "rt_b.wav";
    const multiForm = new FormData();
    multiForm.append(
      "file",
      new File([new Uint8Array([0x01, 0x02])], nameA, { type: "audio/mpeg" })
    );
    multiForm.append(
      "file",
      new File([new Uint8Array([0x03, 0x04])], nameB, { type: "audio/wav" })
    );

    const uploadedPaths: string[] = [
      join(UPLOADS_DIR, expectedA),
      join(UPLOADS_DIR, expectedB),
    ];
    for (const full of uploadedPaths) {
      cleanupPaths.add(full);
    }
    try {
      const multiRes = await testApp.handle(
        new Request("http://localhost/api/files/upload", {
          method: "POST",
          headers: { Cookie: sessionCookie },
          body: multiForm,
        })
      );
      expect(multiRes.status).toBe(200);
      const multiData = (await multiRes.json()) as {
        success: boolean;
        files: string[];
      };
      expect(multiData.success).toBe(true);
      for (const rel of multiData.files) {
        const full = join(UPLOADS_DIR, rel);
        if (!uploadedPaths.includes(full)) {
          uploadedPaths.push(full);
          cleanupPaths.add(full);
        }
      }
      // sanitizeFilename strips leading underscores from uploaded filenames
      expect(multiData.files).toEqual([expectedA, expectedB]);
      for (const full of uploadedPaths) {
        expect(existsSync(full)).toBe(true);
      }
    } finally {
      for (const full of uploadedPaths) {
        rmSync(full, { force: true });
        cleanupPaths.delete(full);
      }
    }
  });

  it("rejects invalid folder names, root/traversal folder delete, and missing file delete", async () => {
    for (const name of ["...", "   "]) {
      const res = await testApp.handle(
        new Request("http://localhost/api/files/folder", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: sessionCookie,
          },
          body: JSON.stringify({ name }),
        })
      );
      expect(res.status).toBe(400);
    }

    // Use "..." because Request/URL parsing collapses literal ".." and "%2e%2e" before routing
    const delTraversalRes = await testApp.handle(
      new Request("http://localhost/api/files/folder/...", {
        method: "DELETE",
        headers: { Cookie: sessionCookie },
      })
    );
    expect(delTraversalRes.status).toBe(400);
    expect(await delTraversalRes.json()).toEqual({
      error: "Cannot delete root or non-existent folder",
    });

    const delMissingRes = await testApp.handle(
      new Request("http://localhost/api/files/__rt_missing.mp3", {
        method: "DELETE",
        headers: { Cookie: sessionCookie },
      })
    );
    expect(delMissingRes.status).toBe(404);
  });

  it("handles transcoder and thumbnail guard/fallback paths", async () => {
    const audioName = `__rt_audio_${Date.now()}.mp3`;
    const audioPath = join(UPLOADS_DIR, audioName);
    const corruptName = `__rt_corrupt_${Date.now()}.mp4`;
    const corruptPath = join(UPLOADS_DIR, corruptName);
    const missingName = `__rt_missing_${Date.now()}.mp4`;

    cleanupPaths.add(audioPath);
    cleanupPaths.add(corruptPath);

    try {
      writeFileSync(audioPath, Buffer.from("not-a-video"));
      writeFileSync(corruptPath, Buffer.from("corrupt-mp4-bytes"));

      expect(await getVideoRenditionPath("", "360p")).toBeNull();
      expect(await getVideoRenditionPath("...", "360p")).toBeNull();
      expect(await getVideoRenditionPath(audioName, "360p")).toBeNull();
      expect(await getVideoRenditionPath(missingName, "360p")).toBeNull();

      expect(await getVideoThumbnailPath("")).toBeNull();
      expect(await getVideoThumbnailPath("...")).toBeNull();
      expect(await getVideoThumbnailPath(audioName)).toBeNull();
      expect(await getVideoThumbnailPath(missingName)).toBeNull();

      const unsupportedRes = await getVideoRenditionPath(corruptName, "999p");
      expect(unsupportedRes).toEqual({
        path: corruptPath,
        isRendition: false,
        resolution: "original",
        mimeType: "video/mp4",
      });

      const autoRes = await getVideoRenditionPath(corruptName, "auto");
      expect(autoRes).toEqual({
        path: corruptPath,
        isRendition: false,
        resolution: "original",
        mimeType: "video/mp4",
      });

      const fallbackRes = await getVideoRenditionPath(corruptName, "360p");
      expect(fallbackRes).toEqual({
        path: corruptPath,
        isRendition: false,
        resolution: "original",
        mimeType: "video/mp4",
      });

      const badThumb = await getVideoThumbnailPath(corruptName);
      expect(badThumb).toBeNull();
    } finally {
      rmSync(audioPath, { force: true });
      rmSync(corruptPath, { force: true });
      cleanupPaths.delete(audioPath);
      cleanupPaths.delete(corruptPath);
    }
  }, 15_000);

  it("transcodes 360p rendition and extracts/serves thumbnail with deduplication and caching", async () => {
    if (!HAS_FFMPEG) {
      return;
    }

    const fixtureName = `__rt_fixture_${Date.now()}.mp4`;
    const fixturePath = join(UPLOADS_DIR, fixtureName);
    cleanupPaths.add(fixturePath);
    const localCleanup: string[] = [fixturePath];

    try {
      const proc = Bun.spawn(
        [
          "ffmpeg",
          "-f",
          "lavfi",
          "-i",
          "color=c=blue:s=320x240:d=0.5",
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-pix_fmt",
          "yuv420p",
          fixturePath,
          "-y",
        ],
        { stdout: "ignore", stderr: "ignore" }
      );
      const exitCode = await proc.exited;
      expect(exitCode).toBe(0);
      expect(existsSync(fixturePath)).toBe(true);

      // (a) Concurrent 360p rendition requests deduplicate and cache
      const [rendA, rendB] = await Promise.all([
        getVideoRenditionPath(fixtureName, "360p"),
        getVideoRenditionPath(fixtureName, "360p"),
      ]);
      expect(rendA).not.toBeNull();
      expect(rendB).not.toBeNull();
      expect(rendA!.isRendition).toBe(true);
      expect(rendA!.resolution).toBe("360p");
      expect(rendA!.mimeType).toBe("video/mp4");
      expect(rendA!.path.startsWith(RENDITIONS_CACHE_DIR)).toBe(true);
      expect(rendB!.path).toBe(rendA!.path);
      expect(statSync(rendA!.path).size).toBeGreaterThan(0);
      localCleanup.push(rendA!.path);
      cleanupPaths.add(rendA!.path);

      const rendCached = await getVideoRenditionPath(fixtureName, "360p");
      expect(rendCached).toEqual(rendA);

      // (b) Concurrent thumbnail requests exercise 00:00:02 -> 00:00:00 seek fallback and cache
      const [thumbA, thumbB] = await Promise.all([
        getVideoThumbnailPath(fixtureName),
        getVideoThumbnailPath(fixtureName),
      ]);
      expect(thumbA).not.toBeNull();
      expect(thumbB).not.toBeNull();
      expect(thumbA!.startsWith(THUMBNAILS_CACHE_DIR)).toBe(true);
      expect(thumbB).toBe(thumbA);
      expect(statSync(thumbA!).size).toBeGreaterThan(0);
      localCleanup.push(thumbA!);
      cleanupPaths.add(thumbA!);

      const thumbCached = await getVideoThumbnailPath(fixtureName);
      expect(thumbCached).toBe(thumbA);

      // (c) Authenticated GET /api/files/thumbnail returns 200 JPEG with cache headers
      const thumbRes = await testApp.handle(
        new Request(
          `http://localhost/api/files/thumbnail?path=${encodeURIComponent(fixtureName)}`,
          { headers: { Cookie: sessionCookie } }
        )
      );
      expect(thumbRes.status).toBe(200);
      expect(thumbRes.headers.get("content-type")).toBe("image/jpeg");
      expect(thumbRes.headers.get("cache-control")).toBe(
        "private, max-age=86400"
      );
      const bytes = new Uint8Array(await thumbRes.arrayBuffer());
      expect(bytes.length).toBeGreaterThan(2);
      expect(bytes[0]).toBe(0xff);
      expect(bytes[1]).toBe(0xd8);
    } finally {
      for (const p of localCleanup) {
        rmSync(p, { force: true });
        cleanupPaths.delete(p);
      }
    }
  }, 20_000);

  it("guards internal cache dirs and hardens folder/file mutations (storage + routes)", async () => {
    const bypassVariants = [
      ".renditions",
      ".thumbnails",
      "..renditions",
      "...thumbnails",
      " .renditions ",
      ".RENDITIONS",
      "sub/..thumbnails",
    ];
    const invalidNonEmptyFolders = ["...", "   ", ...bypassVariants];

    // Unit checks for reserved cache segment detection and sanitizers
    expect(sanitizeFolderName("../../secret/folder")).toBe("secret/folder");
    expect(hasReservedCacheSegment("regular/folder")).toBe(false);
    expect(hasReservedCacheSegment("sub\\.renditions\\file.mp4")).toBe(true);
    for (const variant of bypassVariants) {
      expect(hasReservedCacheSegment(variant)).toBe(true);
      expect(sanitizeFolderName(variant)).toBe("");
      expect(sanitizeFilePath(`${variant}/clip.mp4`)).toBe("");
    }

    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const parentName = `__rt_guard_parent_${suffix}`;
    const parentDir = join(UPLOADS_DIR, parentName);
    const subDir = join(parentDir, "sub");
    const regularFileName = `__rt_guard_file_${suffix}.mp3`;
    const regularFilePath = join(UPLOADS_DIR, regularFileName);
    const nestedFileRel = `${parentName}/nested.mp3`;
    const nestedFilePath = join(UPLOADS_DIR, nestedFileRel);
    const rendDirExisted = existsSync(RENDITIONS_CACHE_DIR);
    const thumbDirExisted = existsSync(THUMBNAILS_CACHE_DIR);
    const rendFixture = join(RENDITIONS_CACHE_DIR, `__rt_guard_rend_${suffix}.mp4`);
    const thumbFixture = join(THUMBNAILS_CACHE_DIR, `__rt_guard_thumb_${suffix}.jpg`);

    try {
      mkdirSync(subDir, { recursive: true });
      mkdirSync(RENDITIONS_CACHE_DIR, { recursive: true });
      mkdirSync(THUMBNAILS_CACHE_DIR, { recursive: true });
      writeFileSync(regularFilePath, "fake-mp3-root");
      writeFileSync(nestedFilePath, "fake-mp3-nested");
      writeFileSync(rendFixture, "cached-rendition");
      writeFileSync(thumbFixture, "cached-thumb");

      // Unit checks: listFiles, createFolder, deleteFolder, deleteFile, moveFile, saveUploadedFile
      for (const folder of invalidNonEmptyFolders) {
        expect(await listFiles(folder)).toEqual([]);
        expect(await createFolder(folder)).toBe(false);
        expect(await deleteFolder(folder)).toBe(false);
        expect(await deleteFile(`${folder}/file.mp4`)).toBe(false);
        expect(await moveFile(regularFileName, folder)).toEqual({ success: false });
        await expect(
          saveUploadedFile(new File(["data"], "ok.mp3", { type: "audio/mpeg" }), folder)
        ).rejects.toThrow("Invalid target directory");
      }

      // createFolder returns false on existing regular file (EEXIST)
      expect(await createFolder(regularFileName)).toBe(false);
      // deleteFolder returns false on nonexistent path and regular file
      expect(await deleteFolder(`__rt_nonexistent_${suffix}`)).toBe(false);
      expect(await deleteFolder(regularFileName)).toBe(false);
      expect(existsSync(regularFilePath)).toBe(true);
      // deleteFile returns false on directory
      expect(await deleteFile(parentName)).toBe(false);
      expect(existsSync(parentDir)).toBe(true);
      // moveFile rejects directory source
      expect(await moveFile(`${parentName}/sub`, "")).toEqual({ success: false });
      expect(existsSync(subDir)).toBe(true);

      // Route: DELETE /api/files/folder/<nonexistent> and <regular-file> return 400
      const delMissingFolderRes = await testApp.handle(
        new Request(`http://localhost/api/files/folder/__rt_nonexistent_${suffix}`, {
          method: "DELETE",
          headers: { Cookie: sessionCookie },
        })
      );
      expect(delMissingFolderRes.status).toBe(400);

      const delFileAsFolderRes = await testApp.handle(
        new Request(`http://localhost/api/files/folder/${encodeURIComponent(regularFileName)}`, {
          method: "DELETE",
          headers: { Cookie: sessionCookie },
        })
      );
      expect(delFileAsFolderRes.status).toBe(400);
      expect(existsSync(regularFilePath)).toBe(true);

      // Route: GET /api/files?folder=... returns empty array for cache dirs and invalid folders
      for (const folder of invalidNonEmptyFolders) {
        const listRes = await testApp.handle(
          new Request(`http://localhost/api/files?folder=${encodeURIComponent(folder)}`, {
            headers: { Cookie: sessionCookie },
          })
        );
        expect(listRes.status).toBe(200);
        const listData = (await listRes.json()) as { files: unknown[] };
        expect(listData.files).toEqual([]);
      }

      // Route: POST /api/files/folder rejects invalid name (with valid parent) and invalid parent (with valid name)
      for (const bad of invalidNonEmptyFolders) {
        const badNameRes = await testApp.handle(
          new Request("http://localhost/api/files/folder", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Cookie: sessionCookie,
            },
            body: JSON.stringify({ name: bad, parent: parentName }),
          })
        );
        expect(badNameRes.status).toBe(400);

        const badParentRes = await testApp.handle(
          new Request("http://localhost/api/files/folder", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Cookie: sessionCookie,
            },
            body: JSON.stringify({ name: "valid_child", parent: bad }),
          })
        );
        expect(badParentRes.status).toBe(400);
      }

      // Route: DELETE /api/files/folder/* rejects reserved cache bypass variants
      for (const bad of bypassVariants) {
        const delCacheRes = await testApp.handle(
          new Request(`http://localhost/api/files/folder/${encodeURIComponent(bad)}`, {
            method: "DELETE",
            headers: { Cookie: sessionCookie },
          })
        );
        expect(delCacheRes.status).toBe(400);
      }
      expect(existsSync(rendFixture)).toBe(true);
      expect(existsSync(thumbFixture)).toBe(true);

      // Route: POST /api/files/upload rejects reserved cache dirs and invalid non-empty folders
      for (const bad of invalidNonEmptyFolders) {
        const form = new FormData();
        form.append("folder", bad);
        form.append(
          "file",
          new File([new Uint8Array([0x01])], `__rt_blocked_${suffix}.mp3`, {
            type: "audio/mpeg",
          })
        );
        const uploadRes = await testApp.handle(
          new Request("http://localhost/api/files/upload", {
            method: "POST",
            headers: { Cookie: sessionCookie },
            body: form,
          })
        );
        expect(uploadRes.status).toBe(400);
      }

      // Route: POST /api/files/move rejects directory source, reserved cache paths, and invalid non-empty targetFolder
      const moveDirRes = await testApp.handle(
        new Request("http://localhost/api/files/move", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: sessionCookie,
          },
          body: JSON.stringify({
            filename: `${parentName}/sub`,
            targetFolder: "",
          }),
        })
      );
      expect(moveDirRes.status).toBe(400);
      expect(existsSync(subDir)).toBe(true);

      for (const bad of invalidNonEmptyFolders) {
        const moveBadTargetRes = await testApp.handle(
          new Request("http://localhost/api/files/move", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Cookie: sessionCookie,
            },
            body: JSON.stringify({
              filename: nestedFileRel,
              targetFolder: bad,
            }),
          })
        );
        expect(moveBadTargetRes.status).toBe(400);
        // Must NOT fall back to moving into root
        expect(existsSync(nestedFilePath)).toBe(true);
      }

      for (const bad of bypassVariants) {
        const moveBadSourceRes = await testApp.handle(
          new Request("http://localhost/api/files/move", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Cookie: sessionCookie,
            },
            body: JSON.stringify({
              filename: `${bad}/__rt_guard_rend_${suffix}.mp4`,
              targetFolder: parentName,
            }),
          })
        );
        expect(moveBadSourceRes.status).toBe(400);
      }

      // Route: DELETE /api/files/* rejects reserved cache paths
      for (const bad of bypassVariants) {
        const fileName = bad.toLowerCase().includes("thumb")
          ? `__rt_guard_thumb_${suffix}.jpg`
          : `__rt_guard_rend_${suffix}.mp4`;
        const delCacheFileRes = await testApp.handle(
          new Request(`http://localhost/api/files/${encodeURIComponent(`${bad}/${fileName}`)}`, {
            method: "DELETE",
            headers: { Cookie: sessionCookie },
          })
        );
        expect(delCacheFileRes.status).toBe(404);
      }
      expect(existsSync(rendFixture)).toBe(true);
      expect(existsSync(thumbFixture)).toBe(true);

      // Moving a regular file back to root (targetFolder: "") still succeeds
      const moveToRootRes = await testApp.handle(
        new Request("http://localhost/api/files/move", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: sessionCookie,
          },
          body: JSON.stringify({
            filename: nestedFileRel,
            targetFolder: "",
          }),
        })
      );
      expect(moveToRootRes.status).toBe(200);
      const moveToRootData = (await moveToRootRes.json()) as {
        success: boolean;
        newPath: string;
      };
      expect(moveToRootData).toEqual({ success: true, newPath: "nested.mp3" });
      cleanupPaths.add(join(UPLOADS_DIR, "nested.mp3"));
    } finally {
      rmSync(parentDir, { recursive: true, force: true });
      rmSync(regularFilePath, { force: true });
      rmSync(join(UPLOADS_DIR, "nested.mp3"), { force: true });
      rmSync(rendFixture, { force: true });
      rmSync(thumbFixture, { force: true });
      cleanupPaths.delete(join(UPLOADS_DIR, "nested.mp3"));
      if (!rendDirExisted) {
        rmSync(RENDITIONS_CACHE_DIR, { recursive: true, force: true });
      }
      if (!thumbDirExisted) {
        rmSync(THUMBNAILS_CACHE_DIR, { recursive: true, force: true });
      }
    }
  });
});
