import { brotliDecompressSync } from "node:zlib";

// Minimal WOFF2 reader for tests: decompresses the font data and returns the
// Unicode cmap (codepoint -> glyph id). Only the cmap table is decoded; WOFF2
// never transforms cmap, so its bytes are the same as in the TTF.
// Spec: https://www.w3.org/TR/WOFF2/

const WOFF2_SIGNATURE = 0x774f4632; // "wOF2"
const HEADER_SIZE = 48;
const TAG_INDEX_MASK = 0x3f;
const ARBITRARY_TAG_INDEX = 0x3f;
const ARBITRARY_TAG_SIZE = 4;
const CMAP_TAG_INDEX = 0;
const GLYF_TAG_INDEX = 10;
const LOCA_TAG_INDEX = 11;
const BASE128_MAX_BYTES = 5;
const FORMAT_4_LAST_CODEPOINT = 0xffff;

type TableEntry = { tagIndex: number; length: number };

const readBase128 = (
  view: DataView,
  offset: number
): { value: number; next: number } => {
  let value = 0;
  for (let i = 0; i < BASE128_MAX_BYTES; i++) {
    const byte = view.getUint8(offset + i);
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) return { value, next: offset + i + 1 };
  }
  throw new Error("WOFF2: UIntBase128 longer than 5 bytes");
};

// glyf/loca are transformed when the version is 0; every other table is
// transformed when the version is not 0. A transformed table stores
// transformLength after origLength, and that is its size in the data stream.
const isTransformed = (tagIndex: number, version: number): boolean =>
  tagIndex === GLYF_TAG_INDEX || tagIndex === LOCA_TAG_INDEX
    ? version === 0
    : version !== 0;

const readTableDirectory = (
  view: DataView,
  numTables: number
): { tables: TableEntry[]; end: number } => {
  const tables: TableEntry[] = [];
  let offset = HEADER_SIZE;
  for (let i = 0; i < numTables; i++) {
    const flags = view.getUint8(offset);
    const tagIndex = flags & TAG_INDEX_MASK;
    const version = flags >> 6;
    offset += 1 + (tagIndex === ARBITRARY_TAG_INDEX ? ARBITRARY_TAG_SIZE : 0);
    const orig = readBase128(view, offset);
    offset = orig.next;
    if (isTransformed(tagIndex, version)) {
      const transformed = readBase128(view, offset);
      offset = transformed.next;
      tables.push({ tagIndex, length: transformed.value });
    } else {
      tables.push({ tagIndex, length: orig.value });
    }
  }
  return { tables, end: offset };
};

const parseFormat4 = (cmap: DataView, start: number): Map<number, number> => {
  const result = new Map<number, number>();
  const segCount = cmap.getUint16(start + 6) / 2;
  const endCodes = start + 14;
  const startCodes = endCodes + segCount * 2 + 2;
  const idDeltas = startCodes + segCount * 2;
  const idRangeOffsets = idDeltas + segCount * 2;
  for (let seg = 0; seg < segCount; seg++) {
    const last = cmap.getUint16(endCodes + seg * 2);
    const first = cmap.getUint16(startCodes + seg * 2);
    const delta = cmap.getInt16(idDeltas + seg * 2);
    const rangeOffsetPos = idRangeOffsets + seg * 2;
    const rangeOffset = cmap.getUint16(rangeOffsetPos);
    for (let cp = first; cp <= last && cp !== FORMAT_4_LAST_CODEPOINT; cp++) {
      if (rangeOffset === 0) {
        result.set(cp, (cp + delta) & 0xffff);
        continue;
      }
      const glyph = cmap.getUint16(
        rangeOffsetPos + rangeOffset + (cp - first) * 2
      );
      result.set(cp, glyph === 0 ? 0 : (glyph + delta) & 0xffff);
    }
  }
  return result;
};

const parseFormat12 = (cmap: DataView, start: number): Map<number, number> => {
  const result = new Map<number, number>();
  const groupCount = cmap.getUint32(start + 12);
  for (let g = 0; g < groupCount; g++) {
    const group = start + 16 + g * 12;
    const first = cmap.getUint32(group);
    const last = cmap.getUint32(group + 4);
    const firstGlyph = cmap.getUint32(group + 8);
    for (let cp = first; cp <= last; cp++) {
      result.set(cp, firstGlyph + (cp - first));
    }
  }
  return result;
};

// Prefers the full-repertoire subtable (format 12) over the BMP one (format 4).
const parseCmap = (cmap: DataView): Map<number, number> => {
  const numTables = cmap.getUint16(2);
  const subtables = Array.from({ length: numTables }, (_, i) => {
    const record = 4 + i * 8;
    const offset = cmap.getUint32(record + 4);
    return {
      platform: cmap.getUint16(record),
      offset,
      format: cmap.getUint16(offset),
    };
  }).filter(s => s.platform === 0 || s.platform === 3);
  const full = subtables.find(s => s.format === 12);
  if (full) return parseFormat12(cmap, full.offset);
  const bmp = subtables.find(s => s.format === 4);
  if (bmp) return parseFormat4(cmap, bmp.offset);
  throw new Error("WOFF2: no Unicode cmap subtable in format 4 or 12");
};

/** Returns the Unicode cmap of a WOFF2 file as codepoint -> glyph id. */
export const readWoff2Cmap = (file: Buffer): Map<number, number> => {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (view.getUint32(0) !== WOFF2_SIGNATURE) {
    throw new Error("WOFF2: bad signature");
  }
  const numTables = view.getUint16(12);
  const compressedSize = view.getUint32(20);
  const { tables, end } = readTableDirectory(view, numTables);
  const data = brotliDecompressSync(file.subarray(end, end + compressedSize));

  // Tables follow each other in directory order with no padding.
  let offset = 0;
  for (const table of tables) {
    if (table.tagIndex === CMAP_TAG_INDEX) {
      return parseCmap(
        new DataView(data.buffer, data.byteOffset + offset, table.length)
      );
    }
    offset += table.length;
  }
  throw new Error("WOFF2: no cmap table");
};
