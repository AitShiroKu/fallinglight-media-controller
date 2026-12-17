/**
 * Zero-dependency, pure TypeScript QR Code generator (ISO/IEC 18004)
 * Supports Byte mode (UTF-8), Versions 1–10, Error Correction Levels L & M,
 * Reed-Solomon ECC over GF(256), standard 8-mask penalty evaluation,
 * and crisp SVG output for 100% offline LAN usage.
 */

export type QrEcLevel = 'L' | 'M';

export interface QrSvgOptions {
  ecLevel?: QrEcLevel;
  margin?: number;
  size?: number;
  darkColor?: string;
  lightColor?: string;
}

export interface QrPathResult {
  viewBox: number;
  path: string;
  moduleCount: number;
}

interface VersionBlockSpec {
  totalDataCodewords: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1DataCw: number;
  g2Blocks: number;
  g2DataCw: number;
}

// Alignment pattern center coordinates for Versions 1..10 (ISO/IEC 18004 Table E.1)
const ALIGNMENT_CENTERS: ReadonlyArray<ReadonlyArray<number>> = [
  [], // index 0 unused
  [], // v1
  [6, 18], // v2
  [6, 22], // v3
  [6, 26], // v4
  [6, 30], // v5
  [6, 34], // v6
  [6, 22, 38], // v7
  [6, 24, 42], // v8
  [6, 26, 46], // v9
  [6, 28, 50], // v10
];

// Error correction block specs for Versions 1..10 (ISO/IEC 18004 Table 9)
const VERSION_SPECS: Record<QrEcLevel, ReadonlyArray<VersionBlockSpec | null>> = {
  L: [
    null,
    { totalDataCodewords: 19, ecPerBlock: 7, g1Blocks: 1, g1DataCw: 19, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 34, ecPerBlock: 10, g1Blocks: 1, g1DataCw: 34, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 55, ecPerBlock: 15, g1Blocks: 1, g1DataCw: 55, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 80, ecPerBlock: 20, g1Blocks: 1, g1DataCw: 80, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 108, ecPerBlock: 26, g1Blocks: 1, g1DataCw: 108, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 136, ecPerBlock: 18, g1Blocks: 2, g1DataCw: 68, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 156, ecPerBlock: 20, g1Blocks: 2, g1DataCw: 78, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 194, ecPerBlock: 24, g1Blocks: 2, g1DataCw: 97, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 232, ecPerBlock: 30, g1Blocks: 2, g1DataCw: 116, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 274, ecPerBlock: 18, g1Blocks: 2, g1DataCw: 68, g2Blocks: 2, g2DataCw: 69 },
  ],
  M: [
    null,
    { totalDataCodewords: 16, ecPerBlock: 10, g1Blocks: 1, g1DataCw: 16, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 28, ecPerBlock: 16, g1Blocks: 1, g1DataCw: 28, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 44, ecPerBlock: 26, g1Blocks: 1, g1DataCw: 44, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 64, ecPerBlock: 18, g1Blocks: 2, g1DataCw: 32, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 86, ecPerBlock: 24, g1Blocks: 2, g1DataCw: 43, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 108, ecPerBlock: 16, g1Blocks: 4, g1DataCw: 27, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 124, ecPerBlock: 18, g1Blocks: 4, g1DataCw: 31, g2Blocks: 0, g2DataCw: 0 },
    { totalDataCodewords: 154, ecPerBlock: 22, g1Blocks: 2, g1DataCw: 38, g2Blocks: 2, g2DataCw: 39 },
    { totalDataCodewords: 182, ecPerBlock: 22, g1Blocks: 3, g1DataCw: 36, g2Blocks: 2, g2DataCw: 37 },
    { totalDataCodewords: 216, ecPerBlock: 26, g1Blocks: 4, g1DataCw: 43, g2Blocks: 1, g2DataCw: 44 },
  ],
};

// GF(256) lookup tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

const rsGeneratorCache = new Map<number, Uint8Array>();

function getRsGenerator(degree: number): Uint8Array {
  const cached = rsGeneratorCache.get(degree);
  if (cached) return cached;

  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const factor = GF_EXP[i];
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  rsGeneratorCache.set(degree, poly);
  return poly;
}

function computeRsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = getRsGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    // Shift remainder left by 1
    for (let j = 0; j < ecCount - 1; j++) {
      rem[j] = rem[j + 1];
    }
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function selectVersion(byteLength: number, ecLevel: QrEcLevel): number {
  for (let v = 1; v <= 10; v++) {
    const spec = VERSION_SPECS[ecLevel][v]!;
    // Byte mode header: 4 bits mode + (8 bits for v1..9, 16 bits for v10) char count
    const countBits = v <= 9 ? 8 : 16;
    const requiredBits = 4 + countBits + byteLength * 8;
    const capacityBits = spec.totalDataCodewords * 8;
    if (requiredBits <= capacityBits) {
      return v;
    }
  }
  throw new Error(`QR payload too long (${byteLength} bytes) for versions 1–10 at ECC ${ecLevel}`);
}

function encodeDataCodewords(bytes: Uint8Array, version: number, totalDataCw: number): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator (0100)
  pushBits(0b0100, 4);
  // Character count indicator
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  // Payload bytes
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const maxBits = totalDataCw * 8;
  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, maxBits - bits.length);
  pushBits(0, terminatorLen);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(totalDataCw);
  const byteCount = bits.length / 8;
  for (let i = 0; i < byteCount; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) {
      b = (b << 1) | bits[i * 8 + j];
    }
    codewords[i] = b;
  }

  // Pad remaining codewords with 0xEC, 0x11 alternating
  let padIdx = 0;
  for (let i = byteCount; i < totalDataCw; i++) {
    codewords[i] = padIdx % 2 === 0 ? 0xec : 0x11;
    padIdx++;
  }

  return codewords;
}

function buildFinalCodewords(dataCw: Uint8Array, spec: VersionBlockSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  let offset = 0;
  for (let i = 0; i < spec.g1Blocks; i++) {
    const block = dataCw.subarray(offset, offset + spec.g1DataCw);
    offset += spec.g1DataCw;
    dataBlocks.push(block);
    ecBlocks.push(computeRsRemainder(block, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Blocks; i++) {
    const block = dataCw.subarray(offset, offset + spec.g2DataCw);
    offset += spec.g2DataCw;
    dataBlocks.push(block);
    ecBlocks.push(computeRsRemainder(block, spec.ecPerBlock));
  }

  const totalBlocks = spec.g1Blocks + spec.g2Blocks;
  const totalBytes = spec.totalDataCodewords + totalBlocks * spec.ecPerBlock;
  const result = new Uint8Array(totalBytes);
  let pos = 0;

  // Interleave data codewords
  const maxDataLen = Math.max(spec.g1DataCw, spec.g2DataCw);
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (i < dataBlocks[b].length) {
        result[pos++] = dataBlocks[b][i];
      }
    }
  }

  // Interleave EC codewords
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < ecBlocks.length; b++) {
      result[pos++] = ecBlocks[b][i];
    }
  }

  return result;
}

function computeFormatBits(ecLevel: QrEcLevel, mask: number): number {
  // L = 01, M = 00
  const ecBits = ecLevel === 'L' ? 0b01 : 0b00;
  const data = (ecBits << 3) | (mask & 0x7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) {
      rem ^= 0x1f25 << (i - 12);
    }
  }
  return (version << 12) | rem;
}

function drawFinderPattern(
  modules: boolean[][],
  isFunction: boolean[][],
  topRow: number,
  leftCol: number
): void {
  const size = modules.length;
  for (let dr = -1; dr <= 7; dr++) {
    const r = topRow + dr;
    if (r < 0 || r >= size) continue;
    for (let dc = -1; dc <= 7; dc++) {
      const c = leftCol + dc;
      if (c < 0 || c >= size) continue;
      isFunction[r][c] = true;
      if (dr === -1 || dr === 7 || dc === -1 || dc === 7) {
        // Separator (white)
        modules[r][c] = false;
      } else if (
        dr === 0 ||
        dr === 6 ||
        dc === 0 ||
        dc === 6 ||
        (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
      ) {
        modules[r][c] = true;
      } else {
        modules[r][c] = false;
      }
    }
  }
}

function drawAlignmentPattern(
  modules: boolean[][],
  isFunction: boolean[][],
  centerRow: number,
  centerCol: number
): void {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const r = centerRow + dr;
      const c = centerCol + dc;
      isFunction[r][c] = true;
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      modules[r][c] = dist === 0 || dist === 2;
    }
  }
}

function placeFormatInfo(
  modules: boolean[][],
  isFunction: boolean[][],
  ecLevel: QrEcLevel,
  mask: number
): void {
  const size = modules.length;
  const bits = computeFormatBits(ecLevel, mask);

  // Copy 1: around top-left finder
  const row8Cols = [0, 1, 2, 3, 4, 5, 7, 8];
  for (let i = 0; i < 8; i++) {
    const dark = ((bits >>> (14 - i)) & 1) === 1;
    modules[8][row8Cols[i]] = dark;
    isFunction[8][row8Cols[i]] = true;
  }
  const col8Rows = [7, 5, 4, 3, 2, 1, 0];
  for (let i = 0; i < 7; i++) {
    const dark = ((bits >>> (6 - i)) & 1) === 1;
    modules[col8Rows[i]][8] = dark;
    isFunction[col8Rows[i]][8] = true;
  }

  // Copy 2: bottom-left (col 8) and top-right (row 8)
  for (let i = 0; i < 7; i++) {
    const dark = ((bits >>> (14 - i)) & 1) === 1;
    modules[size - 1 - i][8] = dark;
    isFunction[size - 1 - i][8] = true;
  }
  for (let i = 0; i < 8; i++) {
    const dark = ((bits >>> (7 - i)) & 1) === 1;
    modules[8][size - 8 + i] = dark;
    isFunction[8][size - 8 + i] = true;
  }
}

function placeVersionInfo(modules: boolean[][], isFunction: boolean[][], version: number): void {
  if (version < 7) return;
  const size = modules.length;
  const bits = computeVersionBits(version);
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) === 1;
    const a = Math.floor(i / 3);
    const b = size - 11 + (i % 3);
    // Bottom-left
    modules[b][a] = dark;
    isFunction[b][a] = true;
    // Top-right
    modules[a][b] = dark;
    isFunction[a][b] = true;
  }
}

function setupFunctionPatterns(version: number): { modules: boolean[][]; isFunction: boolean[][] } {
  const size = 17 + version * 4;
  const modules: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  // 1. Finder patterns + separators
  drawFinderPattern(modules, isFunction, 0, 0);
  drawFinderPattern(modules, isFunction, 0, size - 7);
  drawFinderPattern(modules, isFunction, size - 7, 0);

  // 2. Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    modules[6][i] = dark;
    isFunction[6][i] = true;
    modules[i][6] = dark;
    isFunction[i][6] = true;
  }

  // 3. Alignment patterns
  const centers = ALIGNMENT_CENTERS[version];
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      const r = centers[i];
      const c = centers[j];
      // Skip if overlapping any of the 3 finder patterns
      const inTopLeft = r <= 8 && c <= 8;
      const inTopRight = r <= 8 && c >= size - 9;
      const inBottomLeft = r >= size - 9 && c <= 8;
      if (inTopLeft || inTopRight || inBottomLeft) continue;
      drawAlignmentPattern(modules, isFunction, r, c);
    }
  }

  // 4. Dark module (always at (4*version + 9, 8))
  modules[4 * version + 9][8] = true;
  isFunction[4 * version + 9][8] = true;

  // 5. Reserve format info areas (will be written after mask selection)
  placeFormatInfo(modules, isFunction, 'M', 0);

  // 6. Version info (versions 7..10)
  placeVersionInfo(modules, isFunction, version);

  return { modules, isFunction };
}

function placeDataBits(modules: boolean[][], isFunction: boolean[][], codewords: Uint8Array): void {
  const size = modules.length;
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5; // Skip vertical timing column

    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const col = rightCol - dc;
        if (isFunction[row][col]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          const byte = codewords[bitIdx >>> 3];
          dark = ((byte >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        modules[row][col] = dark;
      }
    }
    upward = !upward;
  }
}

function shouldMask(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return false;
  }
}

function applyMask(
  baseModules: boolean[][],
  isFunction: boolean[][],
  ecLevel: QrEcLevel,
  mask: number
): boolean[][] {
  const size = baseModules.length;
  const out: boolean[][] = Array.from({ length: size }, (_, r) => {
    const row = baseModules[r].slice();
    for (let c = 0; c < size; c++) {
      if (!isFunction[r][c] && shouldMask(mask, r, c)) {
        row[c] = !row[c];
      }
    }
    return row;
  });
  placeFormatInfo(out, isFunction, ecLevel, mask);
  return out;
}

function computePenalty(modules: boolean[][]): number {
  const size = modules.length;
  let penalty = 0;

  // Rule 1: Adjacent modules in row/column with same color (>= 5)
  for (let r = 0; r < size; r++) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r][c];
      if (
        modules[r][c + 1] === color &&
        modules[r + 1][c] === color &&
        modules[r + 1][c + 1] === color
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 3: Finder-like 1:1:3:1:1 patterns with 4 light modules on either side
  const matchesFinderPattern = (get: (i: number) => boolean, start: number): boolean => {
    // 10111010000 or 00001011101
    const a =
      get(start) &&
      !get(start + 1) &&
      get(start + 2) &&
      get(start + 3) &&
      get(start + 4) &&
      !get(start + 5) &&
      get(start + 6) &&
      !get(start + 7) &&
      !get(start + 8) &&
      !get(start + 9) &&
      !get(start + 10);
    if (a) return true;
    return (
      !get(start) &&
      !get(start + 1) &&
      !get(start + 2) &&
      !get(start + 3) &&
      get(start + 4) &&
      !get(start + 5) &&
      get(start + 6) &&
      get(start + 7) &&
      get(start + 8) &&
      !get(start + 9) &&
      get(start + 10)
    );
  };

  for (let r = 0; r < size; r++) {
    const row = modules[r];
    for (let c = 0; c <= size - 11; c++) {
      if (matchesFinderPattern((i) => row[i], c)) penalty += 40;
    }
  }
  for (let c = 0; c < size; c++) {
    for (let r = 0; r <= size - 11; r++) {
      if (matchesFinderPattern((i) => modules[i][c], r)) penalty += 40;
    }
  }

  // Rule 4: Dark/light module balance
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) darkCount++;
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
}

/**
 * Generates a 2D boolean matrix (true = dark module, false = light module)
 * for the given text using UTF-8 Byte mode.
 */
export function generateQrMatrix(text: string, ecLevel: QrEcLevel = 'M'): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const version = selectVersion(bytes.length, ecLevel);
  const spec = VERSION_SPECS[ecLevel][version]!;

  const dataCw = encodeDataCodewords(bytes, version, spec.totalDataCodewords);
  const finalCw = buildFinalCodewords(dataCw, spec);

  const { modules, isFunction } = setupFunctionPatterns(version);
  placeDataBits(modules, isFunction, finalCw);

  let bestMask = 0;
  let bestPenalty = Infinity;
  let bestMatrix: boolean[][] | null = null;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = applyMask(modules, isFunction, ecLevel, mask);
    const penalty = computePenalty(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }

  return bestMatrix ?? applyMask(modules, isFunction, ecLevel, bestMask);
}

/**
 * Generates an optimized SVG path string and viewBox dimension for React <svg> rendering.
 * Combines horizontal runs of dark modules into single rectangles for compact output.
 */
export function generateQrPathData(
  text: string,
  options: { ecLevel?: QrEcLevel; margin?: number } = {}
): QrPathResult {
  const ecLevel = options.ecLevel ?? 'M';
  const margin = options.margin ?? 4;
  const matrix = generateQrMatrix(text, ecLevel);
  const moduleCount = matrix.length;
  const viewBox = moduleCount + margin * 2;

  const parts: string[] = [];
  for (let r = 0; r < moduleCount; r++) {
    let c = 0;
    while (c < moduleCount) {
      if (!matrix[r][c]) {
        c++;
        continue;
      }
      const start = c;
      while (c < moduleCount && matrix[r][c]) {
        c++;
      }
      const runLen = c - start;
      parts.push(`M${start + margin},${r + margin}h${runLen}v1h-${runLen}z`);
    }
  }

  return {
    viewBox,
    path: parts.join(''),
    moduleCount,
  };
}

/**
 * Generates a complete standalone SVG markup string for the given text.
 */
export function generateQrSvg(text: string, options: QrSvgOptions = {}): string {
  const {
    ecLevel = 'M',
    margin = 4,
    size = 220,
    darkColor = '#000000',
    lightColor = '#ffffff',
  } = options;
  const { viewBox, path } = generateQrPathData(text, { ecLevel, margin });
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" ` +
    `viewBox="0 0 ${viewBox} ${viewBox}" shape-rendering="crispEdges">` +
    `<rect width="100%" height="100%" fill="${lightColor}"/>` +
    `<path d="${path}" fill="${darkColor}"/>` +
    `</svg>`
  );
}
