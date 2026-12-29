/**
 * FallingLight Media Controller — Web Server Entry Point
 * 
 * Bun + ElysiaJS server that serves the web UI, manages media files,
 * and stores scheduler configurations. Listens on 0.0.0.0 for LAN access.
 */
import { Elysia } from "elysia";
import { staticPlugin } from "@elysiajs/static";
import { authRoutes } from "./routes/auth";
import { fileRoutes } from "./routes/files";
import { schedulerRoutes } from "./routes/scheduler";
import { settingsRoutes } from "./routes/settings";
import { youtubeRoutes } from "./routes/youtube";
import { streamingRoutes } from "./routes/streaming";
import { switcherRoutes } from "./routes/switcher";
import { startSchedulerDaemon } from "./services/scheduler-daemon";
import { initStorage, isWithinUploadsDir, UPLOADS_DIR } from "./utils/storage";
import { join, resolve, sep } from "node:path";

const PORT = process.env.PORT ?? 6140;
const PROJECT_ROOT = import.meta.dir.replace(/[/\\]src$/, "");

// Initialize storage directories
await initStorage();

const DIST_DIR = resolve(PROJECT_ROOT, "dist");
const DIST_ASSETS_DIR = resolve(DIST_DIR, "assets");
const DIST_ASSETS_PREFIX = DIST_ASSETS_DIR.endsWith(sep) ? DIST_ASSETS_DIR : DIST_ASSETS_DIR + sep;
const PUBLIC_DIR = resolve(PROJECT_ROOT, "public");

async function serveSpaIndex(): Promise<Response> {
  const distIndex = Bun.file(join(DIST_DIR, "index.html"));
  const indexFile = (await distIndex.exists()) ? distIndex : Bun.file(join(PUBLIC_DIR, "index.html"));
  return new Response(indexFile, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-cache, no-store, must-revalidate",
      "pragma": "no-cache",
      "expires": "0",
    },
  });
}

const app = new Elysia()

  // Serve static assets from dist/assets (React 19 + Vite SPA) dynamically if built
  .get("/assets/*", async ({ params, set }) => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(params["*"]);
    } catch {
      set.status = 400;
      return "Invalid asset path";
    }

    if (!decoded || decoded.includes("..") || decoded.startsWith("/") || decoded.includes("\\")) {
      set.status = 400;
      return "Invalid asset path";
    }

    const assetPath = resolve(DIST_ASSETS_DIR, decoded);
    if (!assetPath.startsWith(DIST_ASSETS_PREFIX)) {
      set.status = 403;
      return "Forbidden";
    }

    const file = Bun.file(assetPath);
    if (!(await file.exists())) {
      set.status = 404;
      return "Not Found";
    }

    return new Response(file, {
      headers: {
        "content-type": file.type || "application/octet-stream",
        "cache-control": "public, max-age=86400",
      },
    });
  })

  // Serve static fallback from public/ (stream receiver assets & legacy files)
  .use(
    staticPlugin({
      assets: PUBLIC_DIR,
      prefix: "/",
    })
  )

  // Serve main SPA application root and route fallbacks
  .get("/", serveSpaIndex)
  .get("/player", serveSpaIndex)
  .get("/files", serveSpaIndex)
  .get("/schedule", serveSpaIndex)
  .get("/settings", serveSpaIndex)
  .get("/switcher", serveSpaIndex)

  // Serve uploaded media files from uploads/ with Unicode, nested folders & Range support
  .get("/uploads/*", async ({ params, set }) => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(params["*"]);
    } catch {
      set.status = 400;
      return "Invalid filename";
    }

    // Prevent directory traversal
    if (decoded.includes("..") || decoded.startsWith("/") || decoded.includes("\\")) {
      set.status = 400;
      return "Invalid filename";
    }
    const filePath = resolve(UPLOADS_DIR, decoded);
    if (!isWithinUploadsDir(filePath, false)) {
      set.status = 403;
      return "Forbidden";
    }
    const file = Bun.file(filePath);
    if (await file.exists()) {
      const mimeTypes: Record<string, string> = {
        ".mp3": "audio/mpeg",
        ".wav": "audio/wav",
        ".ogg": "audio/ogg",
        ".flac": "audio/flac",
        ".m4a": "audio/mp4",
        ".aac": "audio/aac",
        ".wma": "audio/x-ms-wma",
        ".mp4": "video/mp4",
        ".webm": "video/webm",
        ".mkv": "video/x-matroska",
        ".avi": "video/x-msvideo",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".svg": "image/svg+xml",
      };
      const ext = decoded.slice(decoded.lastIndexOf(".")).toLowerCase();
      const contentType = mimeTypes[ext] || file.type || "application/octet-stream";

      set.headers["content-type"] = contentType;
      set.headers["x-content-type-options"] = "nosniff";
      if (ext === ".svg") {
        set.headers["content-security-policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
      }
      set.headers["access-control-allow-origin"] = "*";
      set.headers["accept-ranges"] = "bytes";
      return file;
    }
    set.status = 404;
    return "Not Found";
  })

  // Serve streaming receiver pages:
  // /stream       -> Both audio and video
  // /stream/audio -> Audio only
  // /stream/video -> Video only
  .get("/stream", async () => {
    const html = Bun.file(join(PROJECT_ROOT, "public", "stream.html"));
    return new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  })
  .get("/stream/audio", async () => {
    const html = Bun.file(join(PROJECT_ROOT, "public", "stream.html"));
    return new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  })
  .get("/stream/video", async () => {
    const html = Bun.file(join(PROJECT_ROOT, "public", "stream.html"));
    return new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  })

  // Serve wireless phone camera sender page
  .get("/cam", async () => {
    const html = Bun.file(join(PROJECT_ROOT, "public", "cam.html"));
    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-cache, no-store, must-revalidate",
      },
    });
  })

  // API routes
  .use(authRoutes)
  .use(fileRoutes)
  .use(schedulerRoutes)
  .use(settingsRoutes)
  .use(youtubeRoutes)
  .use(streamingRoutes)
  .use(switcherRoutes)

  // Health check
  .get("/api/health", () => ({ status: "ok", time: new Date().toISOString() }));

if (import.meta.main) {
  // Start autonomous background scheduler daemon
  startSchedulerDaemon();

  // Listen on all interfaces for LAN access
  app.listen({
    port: PORT,
    hostname: "0.0.0.0",
  });

  console.log(`
╔══════════════════════════════════════════════════╗
║   [*] FallingLight Media Controller              ║
║   ───────────────────────────────────────────    ║
║   Server running at:                             ║
║     Local:   http://localhost:${PORT}               ║
║     LAN:     http://<your-ip>:${PORT}               ║
║                                                  ║
║   Login: admin / cptw@2468                       ║
╚══════════════════════════════════════════════════╝
`);
}

export { app };
export type App = typeof app;
// reload cache: 1
