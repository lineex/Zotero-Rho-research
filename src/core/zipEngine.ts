/**
 * Zero-dependency ZIP archive reader/writer.
 * Works identically in Zotero 7-11 Cu.Sandbox (where CompressionStream/DecompressionStream
 * are NOT exposed in wantGlobalProperties!), browser windows, and Node 22+:
 *  - Inflate: Uses native DecompressionStream when available, with a complete pure-JS
 *    RFC 1951 (stored + fixed Huffman + dynamic Huffman) inflate fallback!
 *  - Deflate: Uses native CompressionStream (global or Zotero.getMainWindow()) when
 *    available, gracefully falling back to ZIP STORE (method 0 — 100% standard OOXML/ZIP).
 */

declare const Zotero: any;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// --- Complete Pure-JS RFC 1951 Raw Inflate (no Web Streams required) ---
const LEN_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LEN_EXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DIST_EXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const CL_ORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

interface HuffTable {
  counts: Int32Array;
  symbols: Int32Array;
  maxBits: number;
}

function buildHuffTable(lengths: Int32Array, count: number): HuffTable {
  const counts = new Int32Array(16);
  let maxBits = 0;
  for (let i = 0; i < count; i++) {
    const l = lengths[i];
    if (l > 0) {
      counts[l]++;
      if (l > maxBits) maxBits = l;
    }
  }
  const offsets = new Int32Array(16);
  let total = 0;
  for (let b = 1; b <= 15; b++) {
    offsets[b] = total;
    total += counts[b];
  }
  const symbols = new Int32Array(total);
  for (let i = 0; i < count; i++) {
    const l = lengths[i];
    if (l > 0) symbols[offsets[l]++] = i;
  }
  return { counts, symbols, maxBits };
}

const FIXED_LIT = (() => {
  const lens = new Int32Array(288);
  for (let i = 0; i <= 143; i++) lens[i] = 8;
  for (let i = 144; i <= 255; i++) lens[i] = 9;
  for (let i = 256; i <= 279; i++) lens[i] = 7;
  for (let i = 280; i <= 287; i++) lens[i] = 8;
  return buildHuffTable(lens, 288);
})();

const FIXED_DIST = (() => {
  const lens = new Int32Array(32);
  lens.fill(5);
  return buildHuffTable(lens, 32);
})();

export function inflateRawPure(src: Uint8Array): Uint8Array {
  let bytePos = 0;
  let bitBuf = 0;
  let bitCount = 0;

  const readBits = (n: number): number => {
    while (bitCount < n) {
      if (bytePos >= src.length) throw new Error("Unexpected end of DEFLATE stream");
      bitBuf |= src[bytePos++] << bitCount;
      bitCount += 8;
    }
    const val = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCount -= n;
    return val;
  };

  const decodeSym = (t: HuffTable): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= t.maxBits; len++) {
      code |= readBits(1);
      const cnt = t.counts[len];
      if (code - cnt < first) return t.symbols[index + (code - first)];
      index += cnt;
      first = (first + cnt) << 1;
      code <<= 1;
    }
    throw new Error("Invalid Huffman symbol in DEFLATE stream");
  };

  let out = new Uint8Array(Math.max(256, src.length * 3));
  let outLen = 0;
  const ensure = (extra: number) => {
    if (outLen + extra <= out.length) return;
    let nextCap = out.length * 2;
    while (nextCap < outLen + extra) nextCap *= 2;
    const grown = new Uint8Array(nextCap);
    grown.set(out.subarray(0, outLen));
    out = grown;
  };

  let bfinal = 0;
  do {
    bfinal = readBits(1);
    const btype = readBits(2);
    if (btype === 0) {
      bitBuf = 0;
      bitCount = 0;
      if (bytePos + 4 > src.length) throw new Error("Truncated stored block");
      const len = src[bytePos] | (src[bytePos + 1] << 8);
      const nlen = src[bytePos + 2] | (src[bytePos + 3] << 8);
      bytePos += 4;
      if ((len ^ 0xffff) !== nlen) throw new Error("Corrupt stored block length");
      if (bytePos + len > src.length) throw new Error("Truncated stored block payload");
      ensure(len);
      out.set(src.subarray(bytePos, bytePos + len), outLen);
      outLen += len;
      bytePos += len;
    } else if (btype === 1 || btype === 2) {
      let litTable: HuffTable;
      let distTable: HuffTable;
      if (btype === 1) {
        litTable = FIXED_LIT;
        distTable = FIXED_DIST;
      } else {
        const hlit = readBits(5) + 257;
        const hdist = readBits(5) + 1;
        const hclen = readBits(4) + 4;
        const clLens = new Int32Array(19);
        for (let i = 0; i < hclen; i++) clLens[CL_ORDER[i]] = readBits(3);
        const clTable = buildHuffTable(clLens, 19);
        const allLens = new Int32Array(hlit + hdist);
        let idx = 0;
        while (idx < hlit + hdist) {
          const sym = decodeSym(clTable);
          if (sym < 16) {
            allLens[idx++] = sym;
          } else if (sym === 16) {
            if (idx === 0) throw new Error("Invalid repeat code in dynamic Huffman");
            const rep = readBits(2) + 3;
            const prev = allLens[idx - 1];
            for (let k = 0; k < rep && idx < hlit + hdist; k++) allLens[idx++] = prev;
          } else if (sym === 17) {
            const rep = readBits(3) + 3;
            for (let k = 0; k < rep && idx < hlit + hdist; k++) allLens[idx++] = 0;
          } else if (sym === 18) {
            const rep = readBits(7) + 11;
            for (let k = 0; k < rep && idx < hlit + hdist; k++) allLens[idx++] = 0;
          } else {
            throw new Error(`Invalid code length symbol ${sym}`);
          }
        }
        litTable = buildHuffTable(allLens.subarray(0, hlit), hlit);
        distTable = buildHuffTable(allLens.subarray(hlit, hlit + hdist), hdist);
      }

      while (true) {
        const sym = decodeSym(litTable);
        if (sym < 256) {
          ensure(1);
          out[outLen++] = sym;
        } else if (sym === 256) {
          break;
        } else {
          const lIdx = sym - 257;
          if (lIdx < 0 || lIdx >= LEN_BASE.length) throw new Error("Invalid length code");
          const length = LEN_BASE[lIdx] + (LEN_EXTRA[lIdx] ? readBits(LEN_EXTRA[lIdx]) : 0);
          const dSym = decodeSym(distTable);
          if (dSym < 0 || dSym >= DIST_BASE.length) throw new Error("Invalid distance code");
          const dist = DIST_BASE[dSym] + (DIST_EXTRA[dSym] ? readBits(DIST_EXTRA[dSym]) : 0);
          if (dist > outLen) throw new Error("Invalid back-reference distance");
          ensure(length);
          for (let k = 0; k < length; k++) {
            out[outLen] = out[outLen - dist];
            outLen++;
          }
        }
      }
    } else {
      throw new Error(`Unsupported DEFLATE block type ${btype}`);
    }
  } while (!bfinal);

  return out.subarray(0, outLen);
}

function resolveStreamCtor(name: "CompressionStream" | "DecompressionStream"): any {
  const g = globalThis as any;
  if (typeof g?.[name] === "function") return g[name];
  try {
    const mw = typeof Zotero !== "undefined" ? Zotero?.getMainWindow?.() : null;
    if (typeof mw?.[name] === "function") return mw[name];
  } catch {
    // ignore
  }
  return null;
}

async function runStream(input: Uint8Array, stream: any): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  const writePromise = writer.write(copy).then(() => writer.close());
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    out.set(ch, offset);
    offset += ch.byteLength;
  }
  return out;
}

async function deflateRawOptional(data: Uint8Array): Promise<Uint8Array | null> {
  const CS = resolveStreamCtor("CompressionStream");
  if (!CS) return null;
  try {
    return await runStream(data, new CS("deflate-raw"));
  } catch {
    return null;
  }
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const DS = resolveStreamCtor("DecompressionStream");
  if (DS) {
    try {
      return await runStream(data, new DS("deflate-raw"));
    } catch {
      // Fall through to pure-JS RFC 1951 inflate
    }
  }
  return inflateRawPure(data);
}

export interface ZipReadLimits {
  maxEntries?: number;
  maxExpandedBytes?: number;
}

export async function readZip(
  archive: Uint8Array,
  limits: ZipReadLimits = {},
): Promise<Map<string, Uint8Array>> {
  const maxEntries = limits.maxEntries ?? 2000;
  const maxExpanded = limits.maxExpandedBytes ?? 100 * 1024 * 1024;
  const dv = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);

  // Locate End of Central Directory (0x06054b50)
  let eocd = -1;
  const minPos = Math.max(0, archive.byteLength - 65557);
  for (let p = archive.byteLength - 22; p >= minPos; p--) {
    if (dv.getUint32(p, true) === 0x06054b50) {
      eocd = p;
      break;
    }
  }
  if (eocd === -1) throw new Error("无效的 ZIP/DOCX 压缩包：未找到 EOCD 标志。");

  const entryCount = dv.getUint16(eocd + 10, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (entryCount > maxEntries) {
    throw new Error(`ZIP 条目数超过上限（${entryCount} > ${maxEntries}）。`);
  }

  const decoder = new TextDecoder("utf-8");
  const files = new Map<string, Uint8Array>();
  let pos = cdOffset;
  let totalExpanded = 0;

  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > archive.byteLength || dv.getUint32(pos, true) !== 0x02014b50) {
      throw new Error("无效的 ZIP 中央目录条目。");
    }
    const method = dv.getUint16(pos + 10, true);
    const compSize = dv.getUint32(pos + 20, true);
    const uncompSize = dv.getUint32(pos + 24, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commentLen = dv.getUint16(pos + 32, true);
    const localOffset = dv.getUint32(pos + 42, true);
    const name = decoder.decode(archive.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/")) continue;
    totalExpanded += uncompSize;
    if (totalExpanded > maxExpanded) {
      throw new Error(`ZIP 解压总大小超过上限（${maxExpanded} 字节）。`);
    }

    if (localOffset + 30 > archive.byteLength || dv.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`本地文件头损坏：${name}`);
    }
    const lNameLen = dv.getUint16(localOffset + 26, true);
    const lExtraLen = dv.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const rawSlice = archive.subarray(dataStart, dataStart + compSize);

    if (method === 0) {
      files.set(name, new Uint8Array(rawSlice));
    } else if (method === 8) {
      files.set(name, await inflateRaw(rawSlice));
    } else {
      throw new Error(`不支持的 ZIP 压缩方式 ${method}（${name}）。`);
    }
  }

  return files;
}

export async function writeZip(entries: Map<string, Uint8Array>): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const [name, data] of entries) {
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);
    let comp: Uint8Array = data;
    let method = 0;
    if (data.byteLength > 64) {
      const deflated = await deflateRawOptional(data);
      if (deflated && deflated.byteLength < data.byteLength) {
        comp = deflated;
        method = 8;
      }
    }

    const local = new Uint8Array(30 + nameBytes.length + comp.byteLength);
    const ldv = new DataView(local.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    ldv.setUint16(8, method, true);
    ldv.setUint16(10, 0, true);
    ldv.setUint16(12, 0x5421, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, comp.byteLength, true);
    ldv.setUint32(22, data.byteLength, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    local.set(comp, 30 + nameBytes.length);
    localParts.push(local);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, method, true);
    cdv.setUint16(12, 0, true);
    cdv.setUint16(14, 0x5421, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, comp.byteLength, true);
    cdv.setUint32(24, data.byteLength, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += local.byteLength;
  }

  const cdSize = cdParts.reduce((s, p) => s + p.byteLength, 0);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(4, 0, true);
  edv.setUint16(6, 0, true);
  edv.setUint16(8, entries.size, true);
  edv.setUint16(10, entries.size, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, offset, true);
  edv.setUint16(20, 0, true);

  const totalLen = offset + cdSize + 22;
  const result = new Uint8Array(totalLen);
  let cursor = 0;
  for (const p of localParts) {
    result.set(p, cursor);
    cursor += p.byteLength;
  }
  for (const p of cdParts) {
    result.set(p, cursor);
    cursor += p.byteLength;
  }
  result.set(eocd, cursor);
  return result;
}
