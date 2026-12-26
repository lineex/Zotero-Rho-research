import { sha256Hex } from "./identifiers";
import { readZip, writeZip } from "./zipEngine";

export const DOCX_LIMITS = {
  maxArchiveBytes: 25 * 1024 * 1024,
  maxExpandedBytes: 100 * 1024 * 1024,
  maxXmlBytes: 20 * 1024 * 1024,
  maxEntries: 2000,
  maxHistory: 32,
} as const;

export interface DocxRunSegment {
  kind: "text" | "ins" | "del";
  text: string;
  revisionId?: string;
  author?: string;
  date?: string;
}

export interface DocxParagraph {
  index: number;
  style: string;
  plainText: string;
  segments: DocxRunSegment[];
  commentIds: string[];
}

export interface DocxRevision {
  id: string;
  kind: "ins" | "del";
  author: string;
  date: string;
  text: string;
  paragraphIndex: number;
}

export interface DocxComment {
  id: string;
  author: string;
  date: string;
  text: string;
}

export interface DocxInspection {
  digest: string;
  bytes: number;
  entryCount: number;
  paragraphs: DocxParagraph[];
  tables: string[][][];
  revisions: DocxRevision[];
  comments: DocxComment[];
}

function xmlUnescape(str: string): string {
  return String(str || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function xmlEscape(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function attrOf(tagAttrs: string, name: string): string {
  const m = new RegExp(`(?:^|\\s)(?:w:)?${name}="([^"]*)"`, "i").exec(tagAttrs);
  return m ? xmlUnescape(m[1]) : "";
}

function extractTextFromXmlFragment(xml: string, includeDel = false): string {
  const pat = includeDel ? /<w:(?:t|delText)\b[^>]*>([\s\S]*?)<\/w:(?:t|delText)>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g : /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g;
  let out = "";
  let m: RegExpExecArray | null;
  while ((m = pat.exec(xml)) !== null) {
    if (m[0].startsWith("<w:tab")) out += "\t";
    else if (m[0].startsWith("<w:br")) out += "\n";
    else out += xmlUnescape(m[1]);
  }
  return out;
}

function parseParagraphXml(pXml: string, pIndex: number, revisionsOut: DocxRevision[]): DocxParagraph {
  const styleMatch = /<w:pStyle\b[^>]*w:val="([^"]*)"/.exec(pXml);
  const style = styleMatch ? xmlUnescape(styleMatch[1]) : "Normal";

  const commentIds: string[] = [];
  const cPat = /<w:commentRangeStart\b[^>]*w:id="([^"]*)"/g;
  let cm: RegExpExecArray | null;
  while ((cm = cPat.exec(pXml)) !== null) {
    commentIds.push(cm[1]);
  }

  const segments: DocxRunSegment[] = [];
  // Walk top-level <w:ins>, <w:del>, and ordinary <w:r> tokens in order
  const tokenPat = /<w:(ins|del)\b([^>]*)>([\s\S]*?)<\/w:\1>|<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
  let tm: RegExpExecArray | null;
  while ((tm = tokenPat.exec(pXml)) !== null) {
    if (tm[1] === "ins" || tm[1] === "del") {
      const kind = tm[1];
      const attrs = tm[2];
      const inner = tm[3];
      const revId = attrOf(attrs, "id") || `rev_${revisionsOut.length + 1}`;
      const author = attrOf(attrs, "author") || "Unknown";
      const date = attrOf(attrs, "date") || "";
      const text = extractTextFromXmlFragment(inner, true);
      if (text) {
        segments.push({ kind, text, revisionId: revId, author, date });
        revisionsOut.push({ id: revId, kind, author, date, text, paragraphIndex: pIndex });
      }
    } else if (tm[4] !== undefined) {
      const text = extractTextFromXmlFragment(tm[4], false);
      if (text) segments.push({ kind: "text", text });
    }
  }

  const plainText = segments
    .filter((s) => s.kind !== "del")
    .map((s) => s.text)
    .join("");
  return { index: pIndex, style, plainText, segments, commentIds };
}

function parseCommentsXml(xml: string): DocxComment[] {
  const comments: DocxComment[] = [];
  const pat = /<w:comment\b([^>]*)>([\s\S]*?)<\/w:comment>/g;
  let m: RegExpExecArray | null;
  while ((m = pat.exec(xml)) !== null) {
    const attrs = m[1];
    const body = m[2];
    comments.push({
      id: attrOf(attrs, "id"),
      author: attrOf(attrs, "author") || "Reviewer",
      date: attrOf(attrs, "date") || "",
      text: extractTextFromXmlFragment(body, true).trim(),
    });
  }
  return comments;
}

function parseTablesXml(docXml: string): string[][][] {
  const tables: string[][][] = [];
  const tblPat = /<w:tbl\b[^>]*>([\s\S]*?)<\/w:tbl>/g;
  let tm: RegExpExecArray | null;
  while ((tm = tblPat.exec(docXml)) !== null) {
    const rows: string[][] = [];
    const trPat = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
    let rm: RegExpExecArray | null;
    while ((rm = trPat.exec(tm[1])) !== null) {
      const cells: string[] = [];
      const tcPat = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
      let cm: RegExpExecArray | null;
      while ((cm = tcPat.exec(rm[1])) !== null) {
        cells.push(extractTextFromXmlFragment(cm[1], false).trim());
      }
      if (cells.length) rows.push(cells);
    }
    if (rows.length) tables.push(rows);
  }
  return tables;
}

export async function inspectDocx(archiveBytes: Uint8Array): Promise<DocxInspection> {
  if (archiveBytes.byteLength > DOCX_LIMITS.maxArchiveBytes) {
    throw new Error(`DOCX exceeds ${DOCX_LIMITS.maxArchiveBytes} bytes limit.`);
  }
  const digest = await sha256Hex(archiveBytes);
  const entries = await readZip(archiveBytes, {
    maxEntries: DOCX_LIMITS.maxEntries,
    maxExpandedBytes: DOCX_LIMITS.maxExpandedBytes,
  });
  const docBytes = entries.get("word/document.xml");
  if (!docBytes) throw new Error("Invalid DOCX: missing word/document.xml");
  if (docBytes.byteLength > DOCX_LIMITS.maxXmlBytes) {
    throw new Error("DOCX word/document.xml exceeds XML size limit.");
  }

  const decoder = new TextDecoder("utf-8");
  const docXml = decoder.decode(docBytes);
  const commentsBytes = entries.get("word/comments.xml");
  const comments = commentsBytes ? parseCommentsXml(decoder.decode(commentsBytes)) : [];

  const paragraphs: DocxParagraph[] = [];
  const revisions: DocxRevision[] = [];
  const pPat = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
  let pm: RegExpExecArray | null;
  let pIdx = 0;
  while ((pm = pPat.exec(docXml)) !== null) {
    const parsed = parseParagraphXml(pm[1], pIdx, revisions);
    if (parsed.plainText || parsed.segments.length || parsed.commentIds.length) {
      paragraphs.push(parsed);
    }
    pIdx++;
  }

  const tables = parseTablesXml(docXml);
  return {
    digest,
    bytes: archiveBytes.byteLength,
    entryCount: entries.size,
    paragraphs,
    tables,
    revisions,
    comments,
  };
}

export async function applyDocxRevisionDecision(
  archiveBytes: Uint8Array,
  decision: {
    action: "accept" | "reject";
    revisionId?: string;
    all?: boolean;
  },
): Promise<{ bytes: Uint8Array; digest: string; modifiedCount: number }> {
  const entries = await readZip(archiveBytes, {
    maxEntries: DOCX_LIMITS.maxEntries,
    maxExpandedBytes: DOCX_LIMITS.maxExpandedBytes,
  });
  const docBytes = entries.get("word/document.xml");
  if (!docBytes) throw new Error("Invalid DOCX: missing word/document.xml");

  const decoder = new TextDecoder("utf-8");
  const encoder = new TextEncoder();
  let docXml = decoder.decode(docBytes);
  let modifiedCount = 0;

  docXml = docXml.replace(/<w:(ins|del)\b([^>]*)>([\s\S]*?)<\/w:\1>/g, (full, kind, attrs, inner) => {
    const id = attrOf(attrs, "id");
    if (!decision.all && id !== decision.revisionId) {
      return full;
    }
    modifiedCount++;
    if (decision.action === "accept") {
      // Accept insertion -> keep inner runs; accept deletion -> remove entirely
      return kind === "ins" ? inner : "";
    }
    // Reject insertion -> remove; reject deletion -> restore delText as normal <w:t>
    if (kind === "ins") return "";
    return inner
      .replace(/<w:delText\b/g, "<w:t")
      .replace(/<\/w:delText>/g, "</w:t>");
  });

  entries.set("word/document.xml", encoder.encode(docXml));
  const outBytes = await writeZip(entries);
  const digest = await sha256Hex(outBytes);
  return { bytes: outBytes, digest, modifiedCount };
}

export async function addDocxComment(
  archiveBytes: Uint8Array,
  input: { paragraphIndex: number; author: string; text: string; date?: string },
): Promise<{ bytes: Uint8Array; digest: string; commentId: string }> {
  const entries = await readZip(archiveBytes, {
    maxEntries: DOCX_LIMITS.maxEntries,
    maxExpandedBytes: DOCX_LIMITS.maxExpandedBytes,
  });
  const docBytes = entries.get("word/document.xml");
  if (!docBytes) throw new Error("Invalid DOCX: missing word/document.xml");

  const decoder = new TextDecoder("utf-8");
  const encoder = new TextEncoder();
  let docXml = decoder.decode(docBytes);

  // Prepare or update word/comments.xml
  let commentsXml = entries.has("word/comments.xml")
    ? decoder.decode(entries.get("word/comments.xml")!)
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:comments>';

  const existingIds = [...commentsXml.matchAll(/<w:comment\b[^>]*w:id="(\d+)"/g)].map((m) => Number(m[1]));
  const nextId = String((existingIds.length ? Math.max(...existingIds) : 0) + 1);
  const isoDate = input.date || new Date().toISOString();

  const newCommentXml = `<w:comment w:id="${nextId}" w:author="${xmlEscape(input.author || "Reviewer")}" w:date="${xmlEscape(isoDate)}"><w:p><w:r><w:t xml:space="preserve">${xmlEscape(input.text)}</w:t></w:r></w:p></w:comment>`;
  commentsXml = commentsXml.replace(/<\/w:comments>/, `${newCommentXml}</w:comments>`);
  entries.set("word/comments.xml", encoder.encode(commentsXml));

  // Anchor comment to target paragraph in word/document.xml
  let pCounter = 0;
  let anchored = false;
  docXml = docXml.replace(/<w:p\b([^>]*)>([\s\S]*?)<\/w:p>/g, (full, attrs, inner) => {
    const idx = pCounter++;
    if (idx !== input.paragraphIndex) return full;
    anchored = true;
    return `<w:p${attrs}><w:commentRangeStart w:id="${nextId}"/>${inner}<w:commentRangeEnd w:id="${nextId}"/><w:r><w:commentReference w:id="${nextId}"/></w:r></w:p>`;
  });
  if (!anchored) {
    throw new Error(`Paragraph index ${input.paragraphIndex} out of range.`);
  }
  entries.set("word/document.xml", encoder.encode(docXml));

  // Ensure [Content_Types].xml & word/_rels/document.xml.rels declare comments part
  const ctBytes = entries.get("[Content_Types].xml");
  if (ctBytes) {
    let ctXml = decoder.decode(ctBytes);
    if (!ctXml.includes("/word/comments.xml")) {
      ctXml = ctXml.replace(
        /<\/Types>/,
        '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>',
      );
      entries.set("[Content_Types].xml", encoder.encode(ctXml));
    }
  }
  const relsBytes = entries.get("word/_rels/document.xml.rels");
  if (relsBytes) {
    let relsXml = decoder.decode(relsBytes);
    if (!relsXml.includes("comments.xml")) {
      const rIds = [...relsXml.matchAll(/Id="rId(\d+)"/g)].map((m) => Number(m[1]));
      const nextRId = `rId${(rIds.length ? Math.max(...rIds) : 10) + 1}`;
      relsXml = relsXml.replace(
        /<\/Relationships>/,
        `<Relationship Id="${nextRId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>`,
      );
      entries.set("word/_rels/document.xml.rels", encoder.encode(relsXml));
    }
  }

  const outBytes = await writeZip(entries);
  const digest = await sha256Hex(outBytes);
  return { bytes: outBytes, digest, commentId: nextId };
}

/** Generate a valid minimal OOXML .docx from a Markdown manuscript (zero dependencies). */
export async function createDocxFromMarkdown(title: string, markdown: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const pXmlParts: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    let style = "Normal";
    let text = line;
    if (/^###\s+/.test(line)) {
      style = "Heading3";
      text = line.replace(/^###\s+/, "");
    } else if (/^##\s+/.test(line)) {
      style = "Heading2";
      text = line.replace(/^##\s+/, "");
    } else if (/^#\s+/.test(line)) {
      style = "Heading1";
      text = line.replace(/^#\s+/, "");
    } else if (/^>\s?/.test(line)) {
      style = "Quote";
      text = line.replace(/^>\s?/, "");
    }
    pXmlParts.push(
      `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`,
    );
  }
  if (!pXmlParts.length) {
    pXmlParts.push(`<w:p><w:r><w:t>${xmlEscape(title || "Manuscript")}</w:t></w:r></w:p>`);
  }

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${pXmlParts.join("")}<w:sectPr/></w:body></w:document>`;

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:rPr><w:i/></w:rPr></w:style>' +
    "</w:styles>";

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    "</Types>";

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    "</Relationships>";

  const docRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    "</Relationships>";

  const entries = new Map<string, Uint8Array>([
    ["[Content_Types].xml", encoder.encode(contentTypesXml)],
    ["_rels/.rels", encoder.encode(rootRelsXml)],
    ["word/document.xml", encoder.encode(documentXml)],
    ["word/styles.xml", encoder.encode(stylesXml)],
    ["word/_rels/document.xml.rels", encoder.encode(docRelsXml)],
  ]);

  return writeZip(entries);
}

/** Generate a realistic Chinese OOXML .docx sample containing Track Changes (<w:ins>/<w:del>), a table, and Word comments. */
export async function createSampleTrackedDocx(): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body>' +
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>脓毒症早期乳酸清除策略的回顾性队列评估（修订示范稿）</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>研究背景与目的</w:t></w:r></w:p>' +
    '<w:p><w:commentRangeStart w:id="1"/><w:r><w:t xml:space="preserve">本研究纳入 </w:t></w:r>' +
    '<w:del w:id="101" w:author="张伟" w:date="2026-12-22T09:15:00Z"><w:r><w:delText>16</w:delText></w:r></w:del>' +
    '<w:ins w:id="102" w:author="张伟" w:date="2026-12-22T09:15:00Z"><w:r><w:t>20</w:t></w:r></w:ins>' +
    '<w:r><w:t xml:space="preserve"> 例 ICU 脓毒症患者，比较目标导向乳酸清除方案与常规复苏的 28 天结局。</w:t></w:r>' +
    '<w:commentRangeEnd w:id="1"/><w:r><w:commentReference w:id="1"/></w:r></w:p>' +
    '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>主要结果摘要</w:t></w:r></w:p>' +
    '<w:p><w:commentRangeStart w:id="2"/><w:r><w:t xml:space="preserve">干预组 24 小时血乳酸下降幅度</w:t></w:r>' +
    '<w:del w:id="103" w:author="审阅者" w:date="2026-12-23T14:20:00Z"><w:r><w:delText>无显著差异</w:delText></w:r></w:del>' +
    '<w:ins w:id="104" w:author="审阅者" w:date="2026-12-23T14:20:00Z"><w:r><w:t>显著优于对照组（需核对 Welch t 检验置信区间）</w:t></w:r></w:ins>' +
    '<w:r><w:t xml:space="preserve">。</w:t></w:r><w:commentRangeEnd w:id="2"/><w:r><w:commentReference w:id="2"/></w:r></w:p>' +
    '<w:tbl>' +
    '<w:tr><w:tc><w:p><w:r><w:t>分组</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>样本量 (n)</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>28天死亡率</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>对照组</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>10</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>30.0%</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>干预组</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>10</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>10.0%</w:t></w:r></w:p></w:tc></w:tr>' +
    '</w:tbl>' +
    '<w:p><w:r><w:t>提示：点击任意段落可添加新的 Word 批注，右侧修订列表支持逐条或批量接受/拒绝，并自动归档 SHA-256 版本快照。</w:t></w:r></w:p>' +
    '<w:sectPr/></w:body></w:document>';

  const commentsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:comment w:id="1" w:author="方法学审阅" w:date="2026-12-22T10:00:00Z"><w:p><w:r><w:t>请明确入组时间零点（Time-Zero）定义，并确认与 data/sample_cohort_v2.csv 病例数一致。</w:t></w:r></w:p></w:comment>' +
    '<w:comment w:id="2" w:author="统计审阅" w:date="2026-12-23T14:25:00Z"><w:p><w:r><w:t>建议同步补充 95% 置信区间及精确 p 值，避免仅使用“显著”定性描述。</w:t></w:r></w:p></w:comment>' +
    '</w:comments>';

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>' +
    '</w:styles>';

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>' +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const docRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>' +
    '</Relationships>';

  return writeZip(
    new Map<string, Uint8Array>([
      ["[Content_Types].xml", encoder.encode(contentTypesXml)],
      ["_rels/.rels", encoder.encode(rootRelsXml)],
      ["word/document.xml", encoder.encode(documentXml)],
      ["word/styles.xml", encoder.encode(stylesXml)],
      ["word/comments.xml", encoder.encode(commentsXml)],
      ["word/_rels/document.xml.rels", encoder.encode(docRelsXml)],
    ]),
  );
}
