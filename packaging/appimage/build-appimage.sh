#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

APPDIR="${SCRIPT_DIR}/AppDir"
TOOLS_DIR="${SCRIPT_DIR}/.tools"
OUT_DIR="${PROJECT_ROOT}/dist-appimage"

NO_DOWNLOAD=0
APPDIR_ONLY=0
CLEAN=0

usage() {
  cat <<'EOF'
Build a self-contained Linux AppImage for FallingLight Media Controller.

Usage:
  bash packaging/appimage/build-appimage.sh [options]

Options:
  --no-download   Do not download appimagetool if missing; fall back to AppDir-only output
  --appdir-only   Build and verify AppDir without running appimagetool
  --clean         Remove previous AppDir and dist-appimage output before building
  -h, --help      Show this help message and exit
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-download)
      NO_DOWNLOAD=1
      shift
      ;;
    --appdir-only)
      APPDIR_ONLY=1
      shift
      ;;
    --clean)
      CLEAN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: Unknown option '$1'. Run with --help for usage." >&2
      exit 1
      ;;
  esac
done

log() {
  printf '[appimage] %s\n' "$*"
}

warn() {
  printf '[appimage] WARNING: %s\n' "$*" >&2
}

fail() {
  printf '[appimage] ERROR: %s\n' "$*" >&2
  exit 1
}

# 1. Verify prerequisites
command -v bun >/dev/null 2>&1 || fail "'bun' is required to build FallingLight Media Controller."
BUN_BIN="$(readlink -f "$(command -v bun)")"
ARCH="${ARCH:-$(uname -m)}"

VERSION="$(bun -e 'const pkg = await Bun.file(process.argv[1]).json(); console.log(pkg.version || "1.0.0");' "${PROJECT_ROOT}/package.json")"
APPIMAGE_NAME="FallingLight-Media-Controller-${VERSION}-${ARCH}.AppImage"
APPIMAGE_PATH="${OUT_DIR}/${APPIMAGE_NAME}"

log "Building FallingLight Media Controller v${VERSION} (${ARCH})"
log "Project root: ${PROJECT_ROOT}"

if [[ "$CLEAN" -eq 1 ]]; then
  log "Cleaning previous build artifacts..."
  rm -rf "$APPDIR" "$OUT_DIR"
fi

# 2. Ensure dependencies are installed
if [[ ! -d "${PROJECT_ROOT}/node_modules" ]]; then
  log "Installing root dependencies..."
  (cd "$PROJECT_ROOT" && bun install --frozen-lockfile)
fi

if [[ ! -d "${PROJECT_ROOT}/frontend/node_modules" ]]; then
  log "Installing frontend dependencies..."
  (cd "${PROJECT_ROOT}/frontend" && bun install --frozen-lockfile)
fi

# 3. Build frontend SPA (outputs to dist/)
log "Building frontend (bun run build)..."
(cd "$PROJECT_ROOT" && bun run build)

if [[ ! -f "${PROJECT_ROOT}/dist/index.html" ]]; then
  fail "Frontend build did not produce ${PROJECT_ROOT}/dist/index.html"
fi

# 4. Assemble AppDir
log "Assembling AppDir at ${APPDIR}..."
rm -rf "$APPDIR"

APP_LIB_DIR="${APPDIR}/usr/lib/fallinglight-media-controller"
mkdir -p \
  "${APPDIR}/usr/bin" \
  "${APPDIR}/usr/lib" \
  "${APP_LIB_DIR}/src" \
  "${APPDIR}/usr/share/applications" \
  "${APPDIR}/usr/share/icons/hicolor/scalable/apps" \
  "${APPDIR}/usr/share/icons/hicolor/256x256/apps"

# Bundle backend into a single JS file under usr/lib/fallinglight-media-controller/src/index.js
# Keeping the .../src/index.js path ensures src/index.ts's PROJECT_ROOT resolution
# (import.meta.dir.replace(/[/\\]src$/, "")) resolves directly to usr/lib/fallinglight-media-controller.
log "Bundling Bun backend..."
(
  cd "$PROJECT_ROOT"
  bun build \
    --target=bun \
    --minify \
    src/index.ts \
    --outfile "${APP_LIB_DIR}/src/index.js"
)

# Copy static assets (dist/ and public/)
log "Copying dist/ and public/ assets..."
cp -r "${PROJECT_ROOT}/dist" "${APP_LIB_DIR}/dist"
cp -r "${PROJECT_ROOT}/public" "${APP_LIB_DIR}/public"

# Embed Bun runtime binary so the AppImage has zero runtime dependency on system bun
log "Embedding Bun runtime (${BUN_BIN})..."
install -m 755 "$BUN_BIN" "${APPDIR}/usr/bin/bun"

# Bundle non-core shared libraries required by the embedded bun binary (e.g. libicu* on Arch)
if command -v ldd >/dev/null 2>&1; then
  while IFS= read -r lib_path; do
    [[ -n "$lib_path" && -f "$lib_path" ]] || continue
    lib_base="$(basename "$lib_path")"
    case "$lib_base" in
      libicu*.so*)
        log "Bundling shared library ${lib_base}..."
        cp -L "$lib_path" "${APPDIR}/usr/lib/${lib_base}"
        ;;
    esac
  done < <(ldd "$BUN_BIN" 2>/dev/null | awk '/=> \// {print $3}')
fi

# Install AppRun, desktop entry, and icons
install -m 755 "${SCRIPT_DIR}/AppRun" "${APPDIR}/AppRun"
install -m 644 "${SCRIPT_DIR}/fallinglight-media-controller.desktop" "${APPDIR}/fallinglight-media-controller.desktop"
install -m 644 "${SCRIPT_DIR}/fallinglight-media-controller.desktop" "${APPDIR}/usr/share/applications/fallinglight-media-controller.desktop"

SVG_SRC="${SCRIPT_DIR}/fallinglight-media-controller.svg"
install -m 644 "$SVG_SRC" "${APPDIR}/fallinglight-media-controller.svg"
install -m 644 "$SVG_SRC" "${APPDIR}/usr/share/icons/hicolor/scalable/apps/fallinglight-media-controller.svg"

# Render 256x256 PNG icon from SVG for maximum desktop/AppImage compatibility
PNG_TARGET="${APPDIR}/fallinglight-media-controller.png"
if command -v rsvg-convert >/dev/null 2>&1; then
  log "Rendering 256x256 PNG icon via rsvg-convert..."
  rsvg-convert -w 256 -h 256 "$SVG_SRC" -o "$PNG_TARGET"
elif command -v magick >/dev/null 2>&1; then
  log "Rendering 256x256 PNG icon via ImageMagick..."
  magick -background none "$SVG_SRC" -resize 256x256 "$PNG_TARGET"
elif command -v convert >/dev/null 2>&1; then
  log "Rendering 256x256 PNG icon via convert..."
  convert -background none "$SVG_SRC" -resize 256x256 "$PNG_TARGET"
else
  warn "Neither rsvg-convert nor ImageMagick found; using SVG icon only."
fi

if [[ -f "$PNG_TARGET" ]]; then
  install -m 644 "$PNG_TARGET" "${APPDIR}/usr/share/icons/hicolor/256x256/apps/fallinglight-media-controller.png"
  ln -sf "fallinglight-media-controller.png" "${APPDIR}/.DirIcon"
else
  ln -sf "fallinglight-media-controller.svg" "${APPDIR}/.DirIcon"
fi

log "AppDir assembled successfully: ${APPDIR}"

if [[ "$APPDIR_ONLY" -eq 1 ]]; then
  log "--appdir-only specified; skipping appimagetool packaging."
  log "Run directly with: ${APPDIR}/AppRun"
  exit 0
fi

# 5. Locate or download appimagetool
find_appimagetool() {
  if command -v appimagetool >/dev/null 2>&1; then
    command -v appimagetool
    return 0
  fi
  local cached="${TOOLS_DIR}/appimagetool-${ARCH}.AppImage"
  if [[ -x "$cached" ]]; then
    printf '%s' "$cached"
    return 0
  fi
  return 1
}

APPIMAGETOOL=""
if APPIMAGETOOL="$(find_appimagetool)"; then
  log "Using appimagetool: ${APPIMAGETOOL}"
elif [[ "$NO_DOWNLOAD" -eq 1 ]]; then
  warn "appimagetool not found locally and --no-download was specified."
  log "AppDir is ready and runnable directly: ${APPDIR}/AppRun"
  log "To package later, install appimagetool and run:"
  log "  ARCH=${ARCH} appimagetool \"${APPDIR}\" \"${APPIMAGE_PATH}\""
  exit 0
else
  mkdir -p "$TOOLS_DIR"
  CACHED_TOOL="${TOOLS_DIR}/appimagetool-${ARCH}.AppImage"
  DOWNLOAD_URL="https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-${ARCH}.AppImage"
  log "appimagetool not found locally; downloading from ${DOWNLOAD_URL}..."

  DOWNLOAD_OK=0
  if command -v curl >/dev/null 2>&1; then
    if curl -fsSL --connect-timeout 15 --max-time 120 "$DOWNLOAD_URL" -o "${CACHED_TOOL}.tmp"; then
      mv "${CACHED_TOOL}.tmp" "$CACHED_TOOL"
      chmod +x "$CACHED_TOOL"
      DOWNLOAD_OK=1
    else
      rm -f "${CACHED_TOOL}.tmp"
    fi
  elif command -v wget >/dev/null 2>&1; then
    if wget -q --timeout=30 "$DOWNLOAD_URL" -O "${CACHED_TOOL}.tmp"; then
      mv "${CACHED_TOOL}.tmp" "$CACHED_TOOL"
      chmod +x "$CACHED_TOOL"
      DOWNLOAD_OK=1
    else
      rm -f "${CACHED_TOOL}.tmp"
    fi
  else
    warn "Neither curl nor wget is available to download appimagetool."
  fi

  if [[ "$DOWNLOAD_OK" -eq 1 && -s "$CACHED_TOOL" ]]; then
    APPIMAGETOOL="$CACHED_TOOL"
    log "Downloaded appimagetool to ${APPIMAGETOOL}"
  else
    warn "Could not download appimagetool (offline or network error)."
    log "Falling back to AppDir-only output. Run directly with:"
    log "  ${APPDIR}/AppRun"
    exit 0
  fi
fi

# 6. Package AppImage
mkdir -p "$OUT_DIR"
log "Packaging ${APPIMAGE_PATH}..."

ARCH="$ARCH" APPIMAGE_EXTRACT_AND_RUN=1 "$APPIMAGETOOL" "$APPDIR" "$APPIMAGE_PATH"
chmod +x "$APPIMAGE_PATH"

SIZE_HUMAN="$(du -h "$APPIMAGE_PATH" | cut -f1)"
log "AppImage created successfully!"
log "  File: ${APPIMAGE_PATH} (${SIZE_HUMAN})"
log "  Run:  \"${APPIMAGE_PATH}\"            # Desktop app window"
log "  CLI:  \"${APPIMAGE_PATH}\" --headless # Headless server mode"
