import { extractYear, SerializedCreator, yamlEscape } from "./identifiers";

export interface SerializedAttachment {
  id: number;
  key: string;
  title: string;
  contentType: string;
  linkMode: number;
  url?: string;
  path?: string | null;
  exists?: boolean | null;
  annotationCount?: number;
}

export interface SerializedNote {
  id: number;
  key: string;
  title: string;
  html: string;
  text: string;
  tags: string[];
  dateModified?: string;
}

export interface SerializedAnnotation {
  id: number;
  key: string;
  parentAttachmentID: number;
  parentAttachmentKey: string;
  type: string;
  text: string;
  comment: string;
  color: string;
  pageLabel: string;
  sortIndex: string;
  tags: string[];
  dateModified?: string;
}

export interface SerializedCollectionRef {
  id: number;
  key: string;
  name: string;
  path: string;
}

export interface SerializedItem {
  id: number;
  key: string;
  citationKey: string;
  libraryID: number;
  libraryType: string;
  itemType: string;
  title: string;
  shortTitle: string;
  creators: SerializedCreator[];
  date: string;
  year: string;
  publicationTitle: string;
  journalAbbreviation: string;
  volume: string;
  issue: string;
  pages: string;
  publisher: string;
  DOI: string;
  PMID: string;
  PMCID: string;
  arXiv: string;
  ISBN: string;
  ISSN: string;
  url: string;
  language: string;
  abstractNote: string;
  extra: string;
  tags: string[];
  collections: SerializedCollectionRef[];
  dateAdded?: string;
  dateModified?: string;
  isNote: boolean;
  isAttachment: boolean;
  attachments?: SerializedAttachment[];
  notes?: SerializedNote[];
  annotations?: SerializedAnnotation[];
}

export interface ClipPayload {
  citationKey: string;
  itemKey?: string;
  itemTitle?: string;
  attachmentKey?: string;
  annotationKey?: string;
  pageLabel?: string;
  color?: string;
  type?: string;
  text: string;
  comment?: string;
  createdAt?: string;
}

export function formatCreatorsInline(creators: SerializedCreator[]): string {
  if (!creators.length) return "";
  return creators
    .map((c) => (c.name ? c.name : [c.lastName, c.firstName].filter(Boolean).join(", ")))
    .filter(Boolean)
    .join("; ");
}

export function formatMarkdownCard(
  item: SerializedItem,
  options: { includeFrontmatter?: boolean } = {},
): string {
  const includeFrontmatter = options.includeFrontmatter !== false;
  const lines: string[] = [];
  const authors = formatCreatorsInline(item.creators);
  const year = item.year || extractYear(item.date);

  if (includeFrontmatter) {
    lines.push("---");
    lines.push(`zoteroKey: ${yamlEscape(item.key)}`);
    lines.push(`citationKey: ${yamlEscape(item.citationKey)}`);
    lines.push(`itemType: ${yamlEscape(item.itemType)}`);
    lines.push(`title: ${yamlEscape(item.title)}`);
    if (authors) lines.push(`authors: ${yamlEscape(authors)}`);
    if (year) lines.push(`year: ${year}`);
    if (item.publicationTitle) lines.push(`journal: ${yamlEscape(item.publicationTitle)}`);
    if (item.DOI) lines.push(`doi: ${yamlEscape(item.DOI)}`);
    if (item.PMID) lines.push(`pmid: ${yamlEscape(item.PMID)}`);
    if (item.PMCID) lines.push(`pmcid: ${yamlEscape(item.PMCID)}`);
    if (item.arXiv) lines.push(`arxiv: ${yamlEscape(item.arXiv)}`);
    if (item.url) lines.push(`url: ${yamlEscape(item.url)}`);
    if (item.tags.length) {
      lines.push("tags:");
      for (const t of item.tags) lines.push(`  - ${yamlEscape(t)}`);
    }
    if (item.collections.length) {
      lines.push("collections:");
      for (const c of item.collections) lines.push(`  - ${yamlEscape(c.path || c.name)}`);
    }
    lines.push(`zoteroURI: ${yamlEscape(`zotero://select/library/items/${item.key}`)}`);
    lines.push("---", "");
  }

  lines.push(`# ${item.title || item.key}`, "");

  const metaParts: string[] = [];
  if (authors) metaParts.push(`**Authors:** ${authors}`);
  const venueParts = [
    item.publicationTitle,
    year ? `(${year})` : "",
    item.volume ? `Vol. ${item.volume}` : "",
    item.issue ? `(${item.issue})` : "",
    item.pages ? `pp. ${item.pages}` : "",
  ].filter(Boolean);
  if (venueParts.length) metaParts.push(`**Venue:** ${venueParts.join(" ")}`);
  metaParts.push(`**Cite:** \`[@${item.citationKey}]\``);
  if (item.DOI) metaParts.push(`**DOI:** [${item.DOI}](https://doi.org/${encodeURI(item.DOI)})`);
  if (item.PMID) metaParts.push(`**PMID:** ${item.PMID}`);
  if (item.PMCID) metaParts.push(`**PMCID:** ${item.PMCID}`);
  if (item.arXiv) metaParts.push(`**arXiv:** ${item.arXiv}`);
  metaParts.push(`**Zotero:** [Open in Zotero](zotero://select/library/items/${item.key})`);
  for (const m of metaParts) lines.push(`- ${m}`);

  if (item.tags.length) {
    lines.push(`- **Tags:** ${item.tags.map((t) => `\`${t}\``).join(" ")}`);
  }

  if (item.abstractNote) {
    lines.push("", "## Abstract", "", item.abstractNote.trim());
  }

  if (item.attachments?.length) {
    lines.push("", "## Attachments", "");
    for (const att of item.attachments) {
      const label = att.title || att.key;
      const loc = att.path || att.url || "";
      const extras = [att.contentType, att.annotationCount ? `${att.annotationCount} annotations` : ""]
        .filter(Boolean)
        .join(", ");
      lines.push(`- ${label}${extras ? ` (${extras})` : ""}${loc ? ` — \`${loc}\`` : ""}`);
    }
  }

  if (item.annotations?.length) {
    lines.push("", "## Highlights & Annotations", "");
    for (const ann of item.annotations) {
      const page = ann.pageLabel ? `p.${ann.pageLabel}` : "";
      const color = ann.color ? ` [${ann.color}]` : "";
      const head = [page, ann.type].filter(Boolean).join(" · ");
      if (ann.text) {
        lines.push(`> ${ann.text.replace(/\r?\n/g, "\n> ")}`);
        lines.push(`> — *${head}*${color}`);
      }
      if (ann.comment) {
        lines.push(`- **Note (${head}):** ${ann.comment}`);
      }
      lines.push("");
    }
  }

  if (item.notes?.length) {
    lines.push("## Notes", "");
    for (const note of item.notes) {
      lines.push(`### ${note.title || `Note ${note.key}`}`, "", note.text || "_Empty note_", "");
    }
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

export function formatResearchBundle(
  items: SerializedItem[],
  context: {
    pluginVersion: string;
    zoteroVersion?: string;
    collectionName?: string;
    exportedAt?: string;
  },
) {
  return {
    source: "Zotero",
    plugin: "Zotero-Rho-research",
    pluginVersion: context.pluginVersion,
    zoteroVersion: context.zoteroVersion || "",
    schemaVersion: 2,
    exportedAt: context.exportedAt || new Date().toISOString(),
    ...(context.collectionName ? { collection: context.collectionName } : {}),
    count: items.length,
    items,
  };
}

function escapeBibValue(value: string): string {
  return String(value || "")
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/\r?\n/g, " ")
    .trim();
}

export function buildFallbackBibTeX(items: SerializedItem[]): string {
  const typeMap: Record<string, string> = {
    journalArticle: "article",
    book: "book",
    bookSection: "incollection",
    conferencePaper: "inproceedings",
    thesis: "phdthesis",
    report: "techreport",
    preprint: "misc",
    webpage: "online",
  };
  return (
    items
      .map((item) => {
        const bibType = typeMap[item.itemType] || "misc";
        const fields: Array<[string, string]> = [];
        if (item.title) fields.push(["title", `{${escapeBibValue(item.title)}}`]);
        if (item.creators.length) {
          const authors = item.creators
            .map((c) => (c.name ? c.name : [c.lastName, c.firstName].filter(Boolean).join(", ")))
            .filter(Boolean)
            .join(" and ");
          if (authors) fields.push(["author", `{${escapeBibValue(authors)}}`]);
        }
        const year = item.year || extractYear(item.date);
        if (year) fields.push(["year", `{${year}}`]);
        if (item.publicationTitle) {
          const key = bibType === "inproceedings" ? "booktitle" : "journal";
          fields.push([key, `{${escapeBibValue(item.publicationTitle)}}`]);
        }
        if (item.volume) fields.push(["volume", `{${escapeBibValue(item.volume)}}`]);
        if (item.issue) fields.push(["number", `{${escapeBibValue(item.issue)}}`]);
        if (item.pages) fields.push(["pages", `{${escapeBibValue(item.pages)}}`]);
        if (item.publisher) fields.push(["publisher", `{${escapeBibValue(item.publisher)}}`]);
        if (item.DOI) fields.push(["doi", `{${escapeBibValue(item.DOI)}}`]);
        if (item.ISBN) fields.push(["isbn", `{${escapeBibValue(item.ISBN)}}`]);
        if (item.ISSN) fields.push(["issn", `{${escapeBibValue(item.ISSN)}}`]);
        if (item.url) fields.push(["url", `{${escapeBibValue(item.url)}}`]);
        if (item.abstractNote) fields.push(["abstract", `{${escapeBibValue(item.abstractNote)}}`]);
        return `@${bibType}{${item.citationKey},\n${fields.map(([k, v]) => `  ${k} = ${v}`).join(",\n")}\n}`;
      })
      .join("\n\n") + (items.length ? "\n" : "")
  );
}

function parseBibEntries(bib: string): Array<{ key: string; raw: string }> {
  const entries: Array<{ key: string; raw: string }> = [];
  const text = String(bib || "");
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf("@", i);
    if (at === -1) break;
    const headerMatch = /^@([a-zA-Z]+)\s*\{\s*([^,\s]+)\s*,/.exec(text.slice(at));
    if (!headerMatch) {
      i = at + 1;
      continue;
    }
    const openBrace = text.indexOf("{", at);
    let depth = 0;
    let end = openBrace;
    for (; end < text.length; end++) {
      const ch = text[end];
      if (ch === "\\") {
        end++;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) break;
      }
    }
    if (depth === 0) {
      entries.push({ key: headerMatch[2].trim(), raw: text.slice(at, end + 1).trim() });
      i = end + 1;
    } else {
      break;
    }
  }
  return entries;
}

export function mergeBibTeXEntries(existingBib: string, incomingBib: string): string {
  const map = new Map<string, string>();
  const order: string[] = [];
  for (const e of parseBibEntries(existingBib)) {
    if (!map.has(e.key)) order.push(e.key);
    map.set(e.key, e.raw);
  }
  for (const e of parseBibEntries(incomingBib)) {
    if (!map.has(e.key)) order.push(e.key);
    map.set(e.key, e.raw);
  }
  return order.length ? order.map((k) => map.get(k)!).join("\n\n") + "\n" : "";
}

export function formatClipMarkdown(clip: ClipPayload): string {
  const ts = clip.createdAt || new Date().toISOString();
  const metaParts: string[] = [];
  if (clip.citationKey) metaParts.push(`[@${clip.citationKey}]`);
  if (clip.pageLabel) metaParts.push(`p.${clip.pageLabel}`);
  if (clip.type) metaParts.push(clip.type);
  if (clip.color) metaParts.push(`[${clip.color}]`);

  let deepLink = "";
  if (clip.attachmentKey) {
    const params = new URLSearchParams();
    if (clip.pageLabel) params.set("page", clip.pageLabel);
    if (clip.annotationKey) params.set("annotation", clip.annotationKey);
    const qs = params.toString();
    deepLink = `zotero://open-pdf/library/items/${clip.attachmentKey}${qs ? `?${qs}` : ""}`;
  } else if (clip.itemKey) {
    deepLink = `zotero://select/library/items/${clip.itemKey}`;
  }

  const lines: string[] = [];
  if (clip.itemTitle) lines.push(`### ${clip.itemTitle}`);
  const quoteBody = String(clip.text || "").trim();
  if (quoteBody) lines.push(`> ${quoteBody.replace(/\r?\n/g, "\n> ")}`);
  const footer = [metaParts.join(" · "), deepLink ? `[Open in Zotero](${deepLink})` : "", ts.slice(0, 16).replace("T", " ")]
    .filter(Boolean)
    .join(" — ");
  if (footer) lines.push(`> — ${footer}`);
  if (clip.comment?.trim()) lines.push("", `**Note:** ${clip.comment.trim()}`);
  return lines.join("\n") + "\n";
}

function csvCell(val: string): string {
  const s = String(val ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildMatrixCSV(headers: string[], rows: string[][]): string {
  return [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\r\n") + "\r\n";
}

function mdCell(val: string): string {
  return String(val ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function buildMatrixMarkdown(headers: string[], rows: string[][]): string {
  return [
    `| ${headers.map(mdCell).join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${r.map(mdCell).join(" | ")} |`),
  ].join("\n") + "\n";
}

export interface EvidenceManifestFile {
  path: string;
  bytes: number;
  sha256: string;
  kind: string;
}

export function buildEvidenceManifest(input: {
  projectName: string;
  pluginVersion: string;
  exportedAt?: string;
  files: EvidenceManifestFile[];
}) {
  return {
    schemaVersion: 1,
    plugin: "Zotero-Rho-research",
    pluginVersion: input.pluginVersion,
    projectName: input.projectName,
    exportedAt: input.exportedAt || new Date().toISOString(),
    fileCount: input.files.length,
    totalBytes: input.files.reduce((acc, f) => acc + f.bytes, 0),
    files: input.files,
  };
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, any>;
}

export function mcpSuccess(id: string | number | null, result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

export function mcpError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

export function mcpToolResult(payload: unknown, isError = false) {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  return {
    content: [{ type: "text", text }],
    ...(payload && typeof payload === "object" && !isError ? { structuredContent: payload } : {}),
    isError,
  };
}

export const MCP_TOOL_DEFINITIONS = [
  {
    name: "search_library",
    description: "Search the local Zotero library by title, author, DOI, year, or keyword.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 20 },
        offset: { type: "integer", minimum: 0, default: 0 },
        mode: { type: "string", enum: ["minimal", "full"], default: "minimal" },
        libraryID: { type: "integer" },
      },
    },
  },
  {
    name: "list_citation_styles",
    description: "List installed CSL citation styles in Zotero.",
    inputSchema: {
      type: "object",
      properties: { filter: { type: "string" } },
    },
  },
  {
    name: "get_citation",
    description: "Format in-text citation or bibliography for Zotero item keys using a CSL style.",
    inputSchema: {
      type: "object",
      required: ["itemKeys", "style", "mode"],
      properties: {
        itemKeys: { type: "array", items: { type: "string" } },
        style: { type: "string" },
        mode: { type: "string", enum: ["citation", "bibliography"] },
        contentType: { type: "string", enum: ["text", "html"], default: "text" },
      },
    },
  },
] as const;
