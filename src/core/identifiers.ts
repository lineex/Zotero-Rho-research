export type CiteKeyMode = "authorYear" | "authorYearTitle" | "zoteroKey";

export interface SerializedCreator {
  creatorType: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  fieldMode?: number;
}

export function normalizeServiceURL(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) throw new Error("Empty URL");
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are supported");
  }
  parsed.hash = "";
  return parsed.href;
}

export function normalizeApiBaseURL(raw: string): string {
  const trimmed = String(raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) throw new Error("Empty API base URL");
  const u = new URL(trimmed);
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error("Only http:// or https:// API base URLs are supported");
  }
  return u.href.replace(/\/+$/, "");
}

export function isLoopbackOrigin(origin: string | undefined | null, configuredURL?: string): boolean {
  if (!origin) return true;
  const trimmed = origin.trim();
  if (!trimmed) return true;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]") {
    return true;
  }
  if (configuredURL) {
    try {
      const cfg = new URL(configuredURL);
      return cfg.origin.toLowerCase() === parsed.origin.toLowerCase();
    } catch {
      return false;
    }
  }
  return false;
}

export function safeEqualToken(expected: string, provided: string | undefined | null): boolean {
  if (!expected) return true;
  if (!provided) return false;
  if (expected.length !== provided.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  }
  return diff === 0;
}

export function extractBearerToken(
  authHeader: string | undefined | null,
  customHeader: string | undefined | null,
): string {
  if (customHeader && customHeader.trim()) return customHeader.trim();
  if (authHeader && /^Bearer\s+/i.test(authHeader.trim())) {
    return authHeader.trim().replace(/^Bearer\s+/i, "").trim();
  }
  return "";
}

export function parseExtraIdentifiers(extra: string): {
  PMID: string;
  PMCID: string;
  arXiv: string;
  citationKey: string;
  DOI: string;
} {
  const text = String(extra || "");
  const pmidMatch = text.match(/(?:^|\n)\s*PMID\s*:\s*(\d+)/i);
  const pmcidMatch = text.match(/(?:^|\n)\s*PMCID\s*:\s*(PMC\d+)/i);
  const arxivMatch = text.match(/(?:^|\n)\s*arXiv\s*:\s*([^\s\n]+)/i);
  const citeKeyMatch = text.match(/(?:^|\n)\s*Citation Key\s*:\s*([^\s\n]+)/i);
  const doiMatch = text.match(/(?:^|\n)\s*DOI\s*:\s*(10\.\S+)/i);
  return {
    PMID: pmidMatch ? pmidMatch[1].trim() : "",
    PMCID: pmcidMatch ? pmcidMatch[1].toUpperCase().trim() : "",
    arXiv: arxivMatch ? arxivMatch[1].trim() : "",
    citationKey: citeKeyMatch ? citeKeyMatch[1].trim() : "",
    DOI: doiMatch ? doiMatch[1].replace(/[.,;]+$/, "").trim() : "",
  };
}

export function extractYear(dateStr: string): string {
  const m = String(dateStr || "").match(/\b(1[5-9]\d{2}|20\d{2}|21\d{2})\b/);
  return m ? m[1] : "";
}

function slugToken(input: string): string {
  return String(input || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

const STOP_WORDS = new Set([
  "a", "an", "the", "of", "in", "on", "for", "and", "or", "to", "with", "from", "by", "at", "as",
]);

export function buildCitationKey(
  item: {
    key: string;
    creators?: SerializedCreator[];
    year?: string;
    date?: string;
    title?: string;
    extra?: string;
  },
  mode: CiteKeyMode = "authorYear",
): string {
  if (mode === "zoteroKey") return item.key || "unknown";
  const fromExtra = parseExtraIdentifiers(item.extra || "").citationKey;
  if (fromExtra) return fromExtra;

  const firstCreator = item.creators?.[0];
  const rawAuthor = firstCreator?.lastName || firstCreator?.name || "ref";
  const author = slugToken(rawAuthor) || "ref";
  const year = item.year || extractYear(item.date || "") || "nd";

  if (mode === "authorYear") {
    const suffix = item.key ? item.key.slice(0, 4).toLowerCase() : "";
    return author === "ref" && year === "nd" && suffix ? `ref${suffix}` : `${author}${year}`;
  }

  const words = String(item.title || "")
    .split(/\s+/)
    .map((w) => slugToken(w))
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  const titleWord = words[0] || "";
  return `${author}${year}${titleWord}`;
}

export function stripHtmlToText(html: string): string {
  return String(html || "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(p|div|li|h[1-6]|tr|blockquote)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function escapeHtml(input: string): string {
  return String(input || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function yamlEscape(value: string): string {
  const s = String(value ?? "").replace(/\r?\n/g, " ").trim();
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function sanitizeFileSegment(name: string, maxLen = 48): string {
  const cleaned = String(name || "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");
  return (cleaned || "item").slice(0, maxLen);
}

export function buildTimestampSlug(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function validateProjectRelativePath(raw: string): string {
  const normalized = String(raw || "").replace(/\\/g, "/").trim();
  if (!normalized || normalized.length > 1024 || normalized.startsWith("/") || /[:\u0000]/.test(normalized)) {
    throw new Error("Path must be project-relative without drive letters or leading slash.");
  }
  const parts = normalized.split("/");
  if (parts.some((p) => !p || p === "." || p === ".." || p.toLowerCase() === ".git")) {
    throw new Error("Path contains disallowed segment.");
  }
  return parts.join("/");
}

// Pure-JS FIPS 180-4 SHA-256 (zero dependency on WebCrypto crypto.subtle,
// works identically in Zotero 7-11 Cu.Sandbox, Chrome windows, Workers, and Node).
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256HexSync(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const bitLen = bytes.length * 8;
  const paddedLen = (((bytes.length + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((n) => n.toString(16).padStart(8, "0")).join("");
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  return sha256HexSync(input);
}

export function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).byteLength;
}

export function truncateUtf8(str: string, maxBytes: number): string {
  const enc = new TextEncoder();
  const bytes = enc.encode(str);
  if (bytes.byteLength <= maxBytes) return str;
  const sliced = bytes.subarray(0, maxBytes);
  return new TextDecoder("utf-8", { fatal: false }).decode(sliced);
}
