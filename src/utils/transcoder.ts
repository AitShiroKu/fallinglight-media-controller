/**
 * Video Transcoder Utility — On-demand video downscaling and caching.
 * Allows streaming receivers to independently request different resolutions
 * (1080p, 720p, 480p, 360p) without affecting controller or other receivers.
 */
import { stat, mkdir, unlink, rename } from "node:fs/promises";
import { join, resolve, basename, extname } from "node:path";
import { createHash } from "node:crypto";
import { UPLOADS_DIR, isVideoFile, sanitizeFilePath, isWithinUploadsDir } from "./storage";

export const RENDITIONS_CACHE_DIR = join(UPLOADS_DIR, ".renditions");
export const THUMBNAILS_CACHE_DIR = join(UPLOADS_DIR, ".thumbnails");

export const SUPPORTED_RESOLUTIONS: Record<string, number> = {
  "1080p": 1080,
  "720p": 720,
  "480p": 480,
  "360p": 360,
};

const VIDEO_MIME_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
};

function getVideoMimeType(filePath: string): string {
  return VIDEO_MIME_TYPES[extname(filePath).toLowerCase()] || "video/mp4";
}

const activeJobs = new Map<string, Promise<string>>();
const activeThumbJobs = new Map<string, Promise<string | null>>();

const MAX_CONCURRENT_THUMB_JOBS = 3;
let runningThumbJobs = 0;
const thumbQueue: Array<() => void> = [];

async function withThumbSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (runningThumbJobs >= MAX_CONCURRENT_THUMB_JOBS) {
    await new Promise<void>((resolveSlot) => thumbQueue.push(resolveSlot));
  }
  runningThumbJobs++;
  try {
    return await fn();
  } finally {
    runningThumbJobs--;
    const next = thumbQueue.shift();
    if (next) next();
  }
}

export interface RenditionResult {
  path: string;
  isRendition: boolean;
  resolution: string;
  mimeType: string;
}

export async function getVideoRenditionPath(
  relativeFilePath: string,
  targetRes: string
): Promise<RenditionResult | null> {
  const sanitized = sanitizeFilePath(relativeFilePath);
  if (!sanitized) return null;

  const fullSourcePath = resolve(UPLOADS_DIR, sanitized);

  // Security check: ensure path is strictly within uploads directory (no prefix bypass)
  if (!isWithinUploadsDir(fullSourcePath, false)) {
    return null;
  }

  // Ensure it is a valid video file
  if (!isVideoFile(fullSourcePath)) {
    return null;
  }

  // Ensure source file exists on disk and is a regular file
  let sourceStat;
  try {
    sourceStat = await stat(fullSourcePath);
    if (!sourceStat.isFile()) return null;
  } catch {
    return null;
  }

  const normalizedRes = (targetRes || "original").toLowerCase();

  // If original or auto or unsupported resolution, return original file path
  const targetHeight = SUPPORTED_RESOLUTIONS[normalizedRes];
  if (!targetHeight || normalizedRes === "original" || normalizedRes === "auto") {
    return {
      path: fullSourcePath,
      isRendition: false,
      resolution: "original",
      mimeType: getVideoMimeType(fullSourcePath),
    };
  }

  await mkdir(RENDITIONS_CACHE_DIR, { recursive: true });

  // Generate deterministic cache key based on file content signature and target resolution
  const hashKey = `${sanitized}:${sourceStat.size}:${sourceStat.mtimeMs}:${normalizedRes}`;
  const hash = createHash("md5").update(hashKey).digest("hex").slice(0, 16);
  const safeBase = basename(sanitized)
    .replace(/\.[^/.]+$/, "")
    .replace(/[^a-zA-Z0-9_\-\u0E00-\u0E7F]/g, "_");
  const cacheFileName = `${safeBase}_${normalizedRes}_${hash}.mp4`;
  const cacheFilePath = join(RENDITIONS_CACHE_DIR, cacheFileName);

  // Check if cache already exists and has non-zero size
  try {
    const cacheStat = await stat(cacheFilePath);
    if (cacheStat.size > 0) {
      return {
        path: cacheFilePath,
        isRendition: true,
        resolution: normalizedRes,
        mimeType: "video/mp4",
      };
    }
  } catch {}

  // If a transcode job is already running for this file+resolution, await it
  const existingJob = activeJobs.get(cacheFilePath);
  if (existingJob) {
    try {
      const readyPath = await existingJob;
      const isRendition = readyPath !== fullSourcePath;
      return {
        path: readyPath,
        isRendition,
        resolution: isRendition ? normalizedRes : "original",
        mimeType: getVideoMimeType(readyPath),
      };
    } catch {
      return {
        path: fullSourcePath,
        isRendition: false,
        resolution: "original",
        mimeType: getVideoMimeType(fullSourcePath),
      };
    }
  }

  // Start FFmpeg transcode job (register in activeJobs before cleanup can run)
  const job = (async () => {
    const tempPath = `${cacheFilePath}.tmp_${Date.now()}.mp4`;
    try {
      const proc = Bun.spawn(
        [
          "ffmpeg",
          "-i",
          fullSourcePath,
          "-vf",
          `scale=-2:${targetHeight}`,
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-crf",
          "25",
          "-c:a",
          "copy",
          "-movflags",
          "+faststart",
          tempPath,
          "-y",
        ],
        {
          stderr: "ignore",
          stdout: "ignore",
        }
      );

      const exitCode = await proc.exited;
      if (exitCode === 0) {
        await rename(tempPath, cacheFilePath);
        return cacheFilePath;
      } else {
        console.warn(`[Transcoder] FFmpeg exited with code ${exitCode} for ${sanitized}`);
        try {
          await unlink(tempPath);
        } catch {}
        return fullSourcePath;
      }
    } catch (err) {
      console.warn(`[Transcoder] Error transcoding ${sanitized}:`, err);
      try {
        await unlink(tempPath);
      } catch {}
      return fullSourcePath;
    }
  })();

  activeJobs.set(cacheFilePath, job);
  try {
    const finalPath = await job;
    const isRendition = finalPath !== fullSourcePath;
    return {
      path: finalPath,
      isRendition,
      resolution: isRendition ? normalizedRes : "original",
      mimeType: getVideoMimeType(finalPath),
    };
  } finally {
    if (activeJobs.get(cacheFilePath) === job) {
      activeJobs.delete(cacheFilePath);
    }
  }
}

async function runFfmpegFrameExtract(sourcePath: string, seekTime: string, outPath: string): Promise<boolean> {
  try {
    const proc = Bun.spawn(
      [
        "ffmpeg",
        "-ss",
        seekTime,
        "-i",
        sourcePath,
        "-frames:v",
        "1",
        "-vf",
        "scale=480:-2",
        "-q:v",
        "4",
        outPath,
        "-y",
      ],
      { stdout: "ignore", stderr: "ignore" }
    );
    const exitCode = await proc.exited;
    if (exitCode !== 0) return false;
    const outStat = await stat(outPath);
    return outStat.size > 0;
  } catch {
    return false;
  }
}

/**
 * Extract and cache a JPEG thumbnail frame for an uploaded video file.
 * Deduplicates concurrent requests and bounds parallel ffmpeg processes.
 */
export async function getVideoThumbnailPath(relativeFilePath: string): Promise<string | null> {
  const sanitized = sanitizeFilePath(relativeFilePath);
  if (!sanitized) return null;

  const fullSourcePath = resolve(UPLOADS_DIR, sanitized);
  if (!isWithinUploadsDir(fullSourcePath, false)) return null;
  if (!isVideoFile(fullSourcePath)) return null;

  let sourceStat;
  try {
    sourceStat = await stat(fullSourcePath);
    if (!sourceStat.isFile()) return null;
  } catch {
    return null;
  }

  await mkdir(THUMBNAILS_CACHE_DIR, { recursive: true });

  const hashKey = `thumb:${sanitized}:${sourceStat.size}:${sourceStat.mtimeMs}`;
  const hash = createHash("md5").update(hashKey).digest("hex").slice(0, 16);
  const cacheFilePath = join(THUMBNAILS_CACHE_DIR, `${hash}.jpg`);

  try {
    const cacheStat = await stat(cacheFilePath);
    if (cacheStat.size > 0) return cacheFilePath;
  } catch {}

  const existing = activeThumbJobs.get(cacheFilePath);
  if (existing) {
    return existing;
  }

  const job = withThumbSlot(async (): Promise<string | null> => {
    const tempPath = `${cacheFilePath}.tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.jpg`;
    try {
      let ok = await runFfmpegFrameExtract(fullSourcePath, "00:00:02", tempPath);
      if (!ok) {
        try { await unlink(tempPath); } catch {}
        ok = await runFfmpegFrameExtract(fullSourcePath, "00:00:00", tempPath);
      }
      if (ok) {
        await rename(tempPath, cacheFilePath);
        return cacheFilePath;
      }
      try { await unlink(tempPath); } catch {}
      return null;
    } catch {
      try { await unlink(tempPath); } catch {}
      return null;
    }
  });

  activeThumbJobs.set(cacheFilePath, job);
  try {
    return await job;
  } finally {
    if (activeThumbJobs.get(cacheFilePath) === job) {
      activeThumbJobs.delete(cacheFilePath);
    }
  }
}
