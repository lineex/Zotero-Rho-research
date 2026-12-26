import {
  buildCitationKey,
  extractYear,
  parseExtraIdentifiers,
} from "../core/index";
import type { ProjectFileEntry, ResearchProject, WorkspaceData } from "../runtime/store";
import { L, relativeTimeLabel } from "./i18n";

declare const Components: any;

export function getZotero(): any {
  const w = window as any;
  if (w.__rhoInjectedZotero) return w.__rhoInjectedZotero;
  if (w.Zotero) return w.Zotero;
  try { if (w.parent?.Zotero) return w.parent.Zotero; } catch {}
  try { if (w.opener?.Zotero) return w.opener.Zotero; } catch {}
  try {
    return Components.classes["@zotero.org/Zotero;1"]
      .getService(Components.interfaces.nsISupports)
      .wrappedJSObject;
  } catch {
    return null;
  }
}

export function getPlugin(): any {
  const w = window as any;
  if (w.__rhoInjectedPlugin) return w.__rhoInjectedPlugin;
  if (w.ZoteroRhoResearch) return w.ZoteroRhoResearch;
  const z = getZotero();
  return z?.ZoteroRhoResearch || null;
}

export type RouteKey = "home" | "overview" | "studio" | "library" | "graph" | "research" | "skills" | "review";
export type ResearchSubTab = "overview" | "papers" | "branches" | "evidence";
export type ReviewSubTab = "docx" | "handoffs" | "media" | "clips";
export type FileCategory = "all" | "data" | "code" | "results" | "manuscript" | "notes" | "references";
export type ThemePreset = "ink" | "sage" | "warm-paper" | "graphite" | "obsidian";
export type ColorScheme = "system" | "light" | "dark";

export type StudioTabKind =
  | "files"
  | "library"
  | "file"
  | "html"
  | "pdf"
  | "table"
  | "chart"
  | "notebook"
  | "manuscript"
  | "docx"
  | "media"
  | "matrix";

export interface StudioTab {
  id: string;
  kind: StudioTabKind;
  title: string;
  path?: string;
}

export interface HydratedPaper {
  key: string;
  id: number;
  item: any;
  title: string;
  authors: string;
  year: string;
  venue: string;
  DOI: string;
  PMID: string;
  abstractNote: string;
  citationKey: string;
  noteCount: number;
  annotCount: number;
  attCount: number;
}

export interface EvidenceEntry {
  source: "clip" | "annotation";
  id: string;
  itemKey: string;
  citationKey: string;
  itemTitle: string;
  attachmentKey: string;
  attachmentID: number | null;
  annotationKey: string;
  pageLabel: string;
  color: string;
  text: string;
  comment: string;
  createdAt: string;
}

export interface ZoteroCollectionNode {
  id: number;
  key: string;
  name: string;
  parentID: number | null;
  depth: number;
  itemCount: number;
  path: string;
}

export interface ActiveEditorTarget {
  el: HTMLTextAreaElement;
  label: string;
  projId: string;
}

export interface AnalysisContextItem {
  id: string;
  kind: "run" | "table" | "column" | "row" | "chart" | "figure" | "region";
  title: string;
  filePath?: string;
  detail: string;
}

export interface AppState {
  ws: WorkspaceData | null;
  files: ProjectFileEntry[];
  papers: HydratedPaper[];
  evidence: EvidenceEntry[];
  route: RouteKey;
  researchTab: ResearchSubTab;
  reviewTab: ReviewSubTab;
  graphMode: "findings" | "map";
  filesFilter: FileCategory;
  activeCollectionKey: string;
  selectedLibraryItemKey: string | null;
  lastActiveEditor: ActiveEditorTarget | null;
  drawer: null | "agent" | "notes";
  drawerWidth: number;
  notesMode: "read" | "edit";
  navCollapsed: boolean;
  activeBranchId: string | null;
  showTrashedBranches: boolean;
  activeDocxPath: string | null;
  activeMediaPath: string | null;
  activeTablePath: string | null;
  diffTablePath: string | null;
  activeSkillId: string | null;
  answerIndex: number;
  selectedDataRows: Array<Record<string, string>>;
  analysisContext: AnalysisContextItem[];
  pinAnalysisContext: (item: Omit<AnalysisContextItem, "id">, opts?: { openAgent?: boolean; prefillPrompt?: string }) => void;
  leftTabs: StudioTab[];
  rightTabs: StudioTab[];
  activeLeftTab: string;
  activeRightTab: string;
  splitOpen: boolean;
  studioTimelineOpen: boolean;
  theme: ThemePreset;
  scheme: ColorScheme;
  registerEditor: (editor: HTMLTextAreaElement, label: string, projId: string) => void;
  insertIntoTargetEditor: (text: string, proj: ResearchProject, labelHint?: string) => Promise<void>;
  reload: (opts?: { soft?: boolean }) => Promise<void>;
  render: () => void;
  setRoute: (route: RouteKey) => void;
  openTab: (tab: StudioTab, pane?: "left" | "right") => void;
  openFileInStudio: (path: string, pane?: "left" | "right") => void;
  openCiteModal: (editor: HTMLTextAreaElement, proj: ResearchProject) => void;
  toast: (msg: string) => void;
  showError: (msg: string) => void;
  clearError: () => void;
}

// 100% Pure Simplified Chinese Enum Labels
export const BRANCH_STATUS_ZH: Record<string, string> = {
  active: "进行中",
  accepted: "已接纳",
  parked: "已搁置",
  trashed: "回收站",
};

export const HANDOFF_STATUS_ZH: Record<string, string> = {
  pending: "待审阅",
  accepted: "已接纳",
  revision_requested: "需修改",
};

export const SKILL_STATUS_ZH: Record<string, string> = {
  draft: "草稿",
  approved: "已通过",
  needs_revision: "需修改",
};

export const FILE_KIND_ZH: Record<string, string> = {
  markdown: "文档",
  code: "代码",
  table: "表格",
  docx: "Word",
  image: "图片",
  pdf: "PDF",
  text: "文本",
  other: "文件",
};

export const MEDIA_STATUS_ZH: Record<string, string> = {
  open: "待处理",
  accepted: "已接纳",
  resolved: "已解决",
};

export const MS_STATUS_ZH: Record<string, string> = {
  builtin: "内置草稿",
  available: "磁盘可用",
  missing: "磁盘缺失",
};

export const TIMELINE_KIND_ZH: Record<string, string> = {
  project: "项目",
  paper: "文献",
  branch: "分支",
  handoff: "交接",
  file: "文件",
  docx: "文档",
  run: "运行",
  clip: "剪藏",
  skill: "技能",
  export: "导出",
};

export const CATEGORY_ZH: Record<FileCategory, string> = {
  all: "全部",
  data: "数据",
  code: "代码",
  results: "结果与图表",
  manuscript: "终稿",
  notes: "笔记",
  references: "参考文献",
};

export function classifyCategory(f: ProjectFileEntry, trackedMs: string | null): FileCategory {
  if (trackedMs && f.path === trackedMs) return "manuscript";
  if (f.kind === "table") return "data";
  if (f.kind === "code") return "code";
  if (f.kind === "image") return "results";
  if (f.kind === "docx" || /manuscript|paper|draft|终稿|稿件/i.test(f.name)) return "manuscript";
  if (f.kind === "markdown" || f.kind === "text") return "notes";
  if (f.kind === "pdf" || /\.bib$/i.test(f.name)) return "references";
  return "notes";
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, bytes || 0)} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1).replace(/\.0$/, "") : Math.round(v)} ${units[i]}`;
}

export function relativeTimeZh(iso: string): string {
  return relativeTimeLabel(iso);
}

const HUES = ["moss", "iris", "sky", "clay", "rose"] as const;
export function projectHue(seed: string): string {
  let n = 0;
  for (let i = 0; i < seed.length; i++) n = (n * 31 + seed.charCodeAt(i)) % 9973;
  return HUES[n % HUES.length];
}

export function projectInitials(name: string): string {
  const s = (name || "研").trim();
  const cjk = s.replace(/[^\u4e00-\u9fa5]/g, "");
  if (cjk.length >= 2) return cjk.slice(0, 2);
  const words = s.split(/[\s_-]+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return s.slice(0, 2).toUpperCase();
}

export function shortFolderLabel(proj: ResearchProject): string {
  if (!proj.folderPath) return L("Zotero 原生托管工作区", "Zotero Managed Workspace");
  const parts = proj.folderPath.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : proj.folderPath;
}

let toastTimer: number | null = null;
export function showInlineToast(msg: string): void {
  const bar = document.getElementById("toast-bar");
  if (!bar) return;
  bar.textContent = msg;
  bar.hidden = false;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { bar.hidden = true; }, 3200);
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean>,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false) continue;
      if (v === true) {
        if (k === "hidden" || k === "disabled" || k === "checked" || k === "selected") {
          (node as any)[k] = true;
        } else {
          node.setAttribute(k, "");
        }
      } else {
        node.setAttribute(k, v);
      }
    }
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

export function svgEl(tag: string, attrs?: Record<string, string | number>, text?: string): SVGElement {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

export function copyText(text: string): void {
  try {
    const cb = Components.classes["@mozilla.org/widget/clipboardhelper;1"]
      .getService(Components.interfaces.nsIClipboardHelper);
    cb.copyString(text);
    return;
  } catch {
    // Fallback for non-XPCOM preview/test browser
  }
  try {
    void navigator.clipboard?.writeText?.(text);
  } catch {
    // ignore
  }
}

export function safeField(item: any, field: string): string {
  try {
    return String(item.getField(field) || "");
  } catch {
    return "";
  }
}

export function resolveProjectItemKeys(proj: ResearchProject): string[] {
  const z = getZotero();
  const keys = new Set<string>(proj.itemKeys || []);
  const libID = z?.Libraries?.userLibraryID;
  const colKeys = new Set<string>(proj.collectionKeys || []);
  if (proj.zoteroCollectionKey) colKeys.add(proj.zoteroCollectionKey);
  for (const br of proj.branches || []) {
    if (br.status !== "trashed" && br.zoteroCollectionKey) {
      colKeys.add(br.zoteroCollectionKey);
    }
    for (const k of br.itemKeys || []) {
      if (k) keys.add(k);
    }
  }
  for (const colKey of colKeys) {
    try {
      const col = z?.Collections?.getByLibraryAndKey?.(libID, colKey);
      if (!col || col.deleted) continue;
      for (const item of col.getChildItems?.(false) || []) {
        if (item && !item.deleted && item.isRegularItem?.()) keys.add(item.key);
      }
    } catch {
      // ignore
    }
  }
  return [...keys];
}

export function listZoteroCollectionsTree(): ZoteroCollectionNode[] {
  const z = getZotero();
  const libID = z?.Libraries?.userLibraryID;
  if (!z?.Collections?.getByLibrary) return [];
  let cols: any[] = [];
  try {
    const raw = z.Collections.getByLibrary(libID, true);
    cols = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.values(raw) : [];
  } catch {
    try {
      const raw = z.Collections.getByLibrary(libID);
      cols = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.values(raw) : [];
    } catch {
      return [];
    }
  }
  const byId = new Map<number, any>();
  const childrenMap = new Map<number | null, any[]>();
  for (const c of cols) {
    if (!c || c.deleted) continue;
    byId.set(c.id, c);
    const pid = c.parentID || null;
    if (!childrenMap.has(pid)) childrenMap.set(pid, []);
    childrenMap.get(pid)!.push(c);
  }
  for (const arr of childrenMap.values()) {
    arr.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "zh-CN"));
  }
  const out: ZoteroCollectionNode[] = [];
  const seen = new Set<number>();
  const walk = (pid: number | null, depth: number, prefix: string[]) => {
    for (const c of childrenMap.get(pid) || []) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      const name = String(c.name || c.key);
      const parts = [...prefix, name];
      let itemCount = 0;
      try {
        itemCount = (c.getChildItems?.(true) || []).length;
      } catch {
        itemCount = 0;
      }
      out.push({
        id: c.id,
        key: String(c.key),
        name,
        parentID: pid,
        depth,
        itemCount,
        path: parts.join(" / "),
      });
      walk(c.id, depth + 1, parts);
    }
  };
  walk(null, 0, []);
  return out;
}

export function hydrateRawItem(item: any): HydratedPaper {
  const z = getZotero();
  const p = getPlugin();
  const settings = p?.native?.getSettings?.() || { citeKeyFormat: "authorYear" };
  const date = safeField(item, "date");
  const extra = safeField(item, "extra");
  const ids = parseExtraIdentifiers(extra);
  const creators = item.getCreators?.() || [];
  const authors = creators
    .map((c: any) => (c.name ? String(c.name) : [c.lastName, c.firstName].filter(Boolean).join(", ")))
    .filter(Boolean)
    .slice(0, 4)
    .join("；");
  const year = extractYear(date);
  const title = safeField(item, "title") || item.key;
  const attIDs: number[] = item.getAttachments?.() || [];
  let annotCount = 0;
  for (const att of attIDs.length ? z?.Items?.get?.(attIDs) || [] : []) {
    if (att && !att.deleted) annotCount += (att.getAnnotations?.() || []).length;
  }
  return {
    key: String(item.key),
    id: Number(item.id || 0),
    item,
    title,
    authors,
    year,
    venue: safeField(item, "publicationTitle") || safeField(item, "bookTitle"),
    DOI: safeField(item, "DOI") || ids.DOI,
    PMID: ids.PMID,
    abstractNote: safeField(item, "abstractNote"),
    citationKey: buildCitationKey({ key: item.key, creators, year, date, title, extra }, settings.citeKeyFormat),
    noteCount: (item.getNotes?.() || []).length,
    annotCount,
    attCount: attIDs.length,
  };
}

export function hydratePapers(proj: ResearchProject): HydratedPaper[] {
  const z = getZotero();
  const libID = z?.Libraries?.userLibraryID;
  const out: HydratedPaper[] = [];
  for (const key of resolveProjectItemKeys(proj)) {
    const item = z?.Items?.getByLibraryAndKey?.(libID, key);
    if (!item || item.deleted || !item.isRegularItem?.()) continue;
    out.push(hydrateRawItem(item));
  }
  return out;
}

export function collectEvidence(proj: ResearchProject, papers: HydratedPaper[]): EvidenceEntry[] {
  const z = getZotero();
  const entries: EvidenceEntry[] = [];
  const seen = new Set<string>();
  for (const clip of proj.clips || []) {
    if (clip.annotationKey) seen.add(clip.annotationKey);
    entries.push({
      source: "clip",
      id: clip.id,
      itemKey: clip.itemKey,
      citationKey: clip.citationKey,
      itemTitle: clip.itemTitle,
      attachmentKey: clip.attachmentKey,
      attachmentID: null,
      annotationKey: clip.annotationKey,
      pageLabel: clip.pageLabel,
      color: clip.color || "#5046c8",
      text: clip.text,
      comment: clip.comment,
      createdAt: clip.createdAt,
    });
  }
  for (const p of papers) {
    const attIDs: number[] = p.item.getAttachments?.() || [];
    for (const att of attIDs.length ? z?.Items?.get?.(attIDs) || [] : []) {
      if (!att || att.deleted) continue;
      for (const ann of att.getAnnotations?.() || []) {
        if (!ann || ann.deleted || seen.has(ann.key)) continue;
        const text = String(ann.annotationText || "");
        const comment = String(ann.annotationComment || "");
        if (!text && !comment) continue;
        entries.push({
          source: "annotation",
          id: ann.key,
          itemKey: p.key,
          citationKey: p.citationKey,
          itemTitle: p.title,
          attachmentKey: att.key,
          attachmentID: att.id,
          annotationKey: ann.key,
          pageLabel: String(ann.annotationPageLabel || ""),
          color: String(ann.annotationColor || "#ffd400"),
          text,
          comment,
          createdAt: String(ann.dateModified || ""),
        });
      }
    }
  }
  return entries;
}

export function renderSafeMarkdown(target: HTMLElement, md: string): void {
  target.textContent = "";
  const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
  let ul: HTMLUListElement | null = null;
  let inCode = false;
  let codeLang = "";
  let codeBuf: string[] = [];
  let tableBuf: string[] = [];
  let headingIdx = 0;
  const flushList = () => {
    if (ul) { target.appendChild(ul); ul = null; }
  };
  const appendInline = (parent: HTMLElement, text: string) => {
    for (const part of text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\@[^\]]+\]|\*[^*\n]+\*)/g)) {
      if (!part) continue;
      if (part.startsWith("**") && part.endsWith("**")) {
        parent.appendChild(el("strong", {}, part.slice(2, -2)));
      } else if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
        parent.appendChild(el("em", {}, part.slice(1, -1)));
      } else if (part.startsWith("`") && part.endsWith("`")) {
        parent.appendChild(el("code", { class: "mono" }, part.slice(1, -1)));
      } else if (part.startsWith("[@") && part.endsWith("]")) {
        parent.appendChild(el("span", { class: "pill pill-accent" }, part));
      } else {
        parent.appendChild(document.createTextNode(part));
      }
    }
  };
  const flushTable = () => {
    if (!tableBuf.length) return;
    const rows = tableBuf.map((l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim()));
    const isSep = (r: string[]) => r.every((c) => /^:?-{2,}:?$/.test(c));
    const hasHeader = rows.length >= 2 && isSep(rows[1]);
    const wrap = el("div", { class: "data-table-wrap", style: "margin:8px 0;border:1px solid var(--color-divider);border-radius:7px;" });
    const tbl = el("table", { class: "data-table" });
    if (hasHeader) {
      const thead = el("thead");
      const tr = el("tr");
      for (const cell of rows[0]) { const th = el("th"); appendInline(th, cell); tr.appendChild(th); }
      thead.appendChild(tr);
      tbl.appendChild(thead);
    }
    const tb = el("tbody");
    for (const r of rows.slice(hasHeader ? 2 : 0)) {
      const tr = el("tr");
      for (const cell of r) { const td = el("td"); appendInline(td, cell); tr.appendChild(td); }
      tb.appendChild(tr);
    }
    tbl.appendChild(tb);
    wrap.appendChild(tbl);
    target.appendChild(wrap);
    tableBuf = [];
  };

  const flushCodeBlock = () => {
    const codeText = codeBuf.join("\n");
    const normLang = codeLang.trim().toLowerCase();
    const runLang: "js" | "r" | "python" | null =
      normLang === "js" || normLang === "javascript"
        ? "js"
        : normLang === "r" || normLang === "rscript"
          ? "r"
          : normLang === "py" || normLang === "python"
            ? "python"
            : null;
    const wrap = el("div", { class: "md-code-block" });
    const head = el("div", { class: "md-code-head" });
    head.appendChild(el("span", { class: "md-code-lang" }, normLang || L("代码", "code")));
    const acts = el("div", { class: "md-code-acts" });
    const bCopy = el("button", { type: "button", class: "small-button" }, L("复制", "Copy"));
    bCopy.addEventListener("click", () => {
      copyText(codeText);
      showInlineToast(L("已复制代码块内容。", "Code block copied."));
    });
    acts.appendChild(bCopy);
    if (runLang) {
      const bRun = el("button", { type: "button", class: "small-button verified-btn", title: L("将此代码块送入多单元交互笔记本运行", "Send this block to the interactive notebook") }, L("▶ 送入笔记本运行", "▶ Run in Notebook"));
      bRun.addEventListener("click", () => {
        window.dispatchEvent(new CustomEvent("rho:send-to-notebook", { detail: { lang: runLang, code: codeText } }));
      });
      acts.appendChild(bRun);
    }
    head.appendChild(acts);
    wrap.append(head, el("pre", { class: "mono" }, codeText));
    target.appendChild(wrap);
    codeBuf = [];
    codeLang = "";
  };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      flushTable();
      if (inCode) {
        flushCodeBlock();
        inCode = false;
      } else {
        flushList();
        codeLang = line.trim().slice(3).trim();
        inCode = true;
      }
      continue;
    }
    if (inCode) { codeBuf.push(line); continue; }
    if (/^\s*\|.+\|\s*$/.test(line)) {
      flushList();
      tableBuf.push(line);
      continue;
    }
    flushTable();
    if (/^\s*([-*_]){3,}\s*$/.test(line)) {
      flushList();
      target.appendChild(el("hr", { style: "border:0;border-top:1px solid var(--color-hairline);margin:12px 0;" }));
    } else if (/^###\s+/.test(line)) {
      flushList();
      const h = el("h3", { "data-md-heading": String(headingIdx++) });
      appendInline(h, line.replace(/^###\s+/, ""));
      target.appendChild(h);
    } else if (/^##\s+/.test(line)) {
      flushList();
      const h = el("h2", { "data-md-heading": String(headingIdx++) });
      appendInline(h, line.replace(/^##\s+/, ""));
      target.appendChild(h);
    } else if (/^#\s+/.test(line)) {
      flushList();
      const h = el("h1", { "data-md-heading": String(headingIdx++) });
      appendInline(h, line.replace(/^#\s+/, ""));
      target.appendChild(h);
    } else if (/^>\s?/.test(line)) {
      flushList();
      const bq = el("blockquote");
      appendInline(bq, line.replace(/^>\s?/, ""));
      target.appendChild(bq);
    } else if (/^[-*]\s+\[([ xX])\]\s+/.test(line)) {
      if (!ul) ul = el("ul");
      const m = /^[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line)!;
      const li = el("li", { class: "todo-line" });
      const cb = el("input", { type: "checkbox", disabled: true }) as HTMLInputElement;
      cb.checked = m[1].toLowerCase() === "x";
      const sp = el("span");
      appendInline(sp, m[2]);
      li.append(cb, sp);
      ul.appendChild(li);
    } else if (/^[-*]\s+/.test(line)) {
      if (!ul) ul = el("ul");
      const li = el("li");
      appendInline(li, line.replace(/^[-*]\s+/, ""));
      ul.appendChild(li);
    } else if (!line.trim()) {
      flushList();
    } else {
      flushList();
      const p = el("p");
      appendInline(p, line);
      target.appendChild(p);
    }
  }
  if (inCode && codeBuf.length) flushCodeBlock();
  flushTable();
  flushList();
}

export async function createStandaloneZoteroNote(title: string, bodyText: string): Promise<void> {
  const z = getZotero();
  if (!z?.Item) { showInlineToast(L("未连接到 Zotero 数据库，无法保存笔记。", "Not connected to Zotero database.")); return; }
  try {
    const note = new z.Item("note");
    note.libraryID = z.Libraries.userLibraryID;
    const safeT = title.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const safeB = bodyText.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    note.setNote(`<h1>${safeT}</h1><pre style="white-space:pre-wrap;font-family:inherit;">${safeB}</pre>`);
    await note.saveTx();
    showInlineToast(L("已保存为 Zotero 独立笔记。", "Saved as a standalone Zotero note."));
  } catch (err) {
    showInlineToast(L(`保存笔记失败：${err}`, `Failed to save note: ${err}`));
  }
}

export async function openEvidenceInZotero(ev: EvidenceEntry): Promise<void> {
  const z = getZotero();
  if (!z) { showInlineToast(L("未连接到 Zotero。", "Not connected to Zotero.")); return; }
  try {
    const libID = z.Libraries.userLibraryID;
    let attID = ev.attachmentID;
    if (!attID && ev.attachmentKey) {
      attID = z.Items.getByLibraryAndKey(libID, ev.attachmentKey)?.id ?? null;
    }
    if (attID && z.Reader?.open) {
      const page = Number(ev.pageLabel);
      await z.Reader.open(attID, Number.isInteger(page) && page > 0 ? { page } : undefined);
      return;
    }
    if (ev.itemKey) {
      const item = z.Items.getByLibraryAndKey(libID, ev.itemKey);
      if (item) z.getActiveZoteroPane?.()?.selectItem?.(item.id);
    }
  } catch (err) {
    showInlineToast(L(`打开 PDF 失败：${err}`, `Failed to open PDF: ${err}`));
  }
}

export function insertAtCursor(ta: HTMLTextAreaElement, text: string): void {
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
  ta.selectionStart = ta.selectionEnd = start + text.length;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  ta.focus();
}
