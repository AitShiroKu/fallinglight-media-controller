# FallingLight Media Controller — Linux AppImage Packaging

Build a self-contained Linux `.AppImage` that launches FallingLight Media Controller as a desktop application (with bundled Bun runtime, compiled frontend SPA, and static assets).

## Prerequisites

### Build-time
- **Required**: [`bun`](https://bun.sh/) (`>= 1.1`)
- **Optional (recommended)**:
  - `appimagetool` on `PATH` — if not installed, `build-appimage.sh` automatically downloads the official `appimagetool` into `packaging/appimage/.tools/` (pass `--no-download` to skip downloading when offline).
  - `rsvg-convert` (from `librsvg`) or ImageMagick (`magick`/`convert`) — renders the 256×256 PNG icon from `fallinglight-media-controller.svg`.

### Runtime (end-user machine)
- **None required for core media playback & scheduling** (the Bun runtime and server bundle are embedded inside the AppImage).
- **Optional**:
  - A Chromium-based browser (`chromium`, `google-chrome`, `brave`, `microsoft-edge`, `vivaldi`) for a native frameless `--app=` desktop window (falls back automatically to `xdg-open` / default browser).
  - `ffmpeg` and `yt-dlp` on `PATH` for YouTube downloads and media transcoding.

## Building

From the repository root:

```bash
bun run build:appimage
```

Or invoke the script directly with flags:

```bash
# Standard build (downloads appimagetool if missing)
bash packaging/appimage/build-appimage.sh

# Offline / CI fallback (builds runnable AppDir without downloading appimagetool)
bash packaging/appimage/build-appimage.sh --no-download

# Assemble AppDir only (skip appimagetool even if installed)
bash packaging/appimage/build-appimage.sh --appdir-only

# Clean previous AppDir and dist-appimage output before building
bash packaging/appimage/build-appimage.sh --clean
```

The resulting AppImage is written to:

```
dist-appimage/FallingLight-Media-Controller-<version>-<arch>.AppImage
```

## Running

### Desktop mode (double-click or terminal)
```bash
./dist-appimage/FallingLight-Media-Controller-1.0.0-x86_64.AppImage
```
- Starts the FallingLight server on port `6140` (automatically selecting the next free port if `6140` is occupied by another service).
- Waits until `/api/health` responds, then opens the UI in a Chromium-family `--app=` window (or falls back to `xdg-open`).
- Closing the app window cleanly stops the local server.
- Double-clicking the AppImage while it is already running detects the healthy instance and opens a window to it instead of failing with `EADDRINUSE`.

### Headless / Server mode
```bash
./dist-appimage/FallingLight-Media-Controller-1.0.0-x86_64.AppImage --headless
./dist-appimage/FallingLight-Media-Controller-1.0.0-x86_64.AppImage --headless --port 8080
```

### Without FUSE
If the target Linux machine does not have `libfuse2` installed:
```bash
./dist-appimage/FallingLight-Media-Controller-1.0.0-x86_64.AppImage --appimage-extract-and-run
```

## Persistent User Data

All user data is stored outside the read-only AppImage in the XDG data directory:

| Purpose | Default Path | Environment Override |
|---|---|---|
| Uploaded media | `${XDG_DATA_HOME:-$HOME/.local/share}/fallinglight-media-controller/uploads` | `FLMC_UPLOADS_DIR` |
| Schedules & settings | `${XDG_DATA_HOME:-$HOME/.local/share}/fallinglight-media-controller/data` | `FLMC_DATA_DIR` |
| App window browser profile | `${XDG_DATA_HOME:-$HOME/.local/share}/fallinglight-media-controller/browser-profile` | — |

## Environment Variables

| Variable | Description |
|---|---|
| `PORT` | Default port to try (default: `6140`; overridden by `--port`) |
| `FLMC_UPLOADS_DIR` | Custom directory for uploaded media files |
| `FLMC_DATA_DIR` | Custom directory for `schedules.json` and `settings.json` |
| `FLMC_BROWSER` | Force a specific browser binary for desktop `--app=` launch |
