import { getSettings } from "./constants";
import { buildCitationKey, escapeHtml, extractYear, stripHtmlToText } from "./core/index";
import type { ResearchProject } from "./runtime/store";
import { isInternalCollectionSync } from "./zoteroCollectionSync";

declare const Zotero: any;

export interface ExtractedFullText {
  itemKey: string;
  title: string;
  attachmentKey: string;
  attachmentTitle: string;
  charCount: number;
  pageCount: number;
  source: "fulltext-cache" | "pdf-worker" | "abstract-fallback" | "empty";
  text: string;
}

export interface LiveZoteroContext {
  selectedCount: number;
  selectedKeys: string[];
  selectedTitles: string[];
  readerItemKey: string | null;
  readerTitle: string | null;
  readerAttachmentID: number | null;
  collectionKey: string | null;
  collectionName: string | null;
}

const fullTextMemCache = new Map<string, ExtractedFullText>();
let notifierID: string | null = null;
let notifierTimer: any = null;

function safeField(item: any, field: string): string {
  try {
    return String(item.getField(field) || "");
  } catch {
    return "";
  }
}

export async function extractItemFullText(
  itemOrKey: any,
  maxPages = 30,
  forceRefresh = false,
): Promise<ExtractedFullText> {
  const libID = Zotero?.Libraries?.userLibraryID;
  const item =
    typeof itemOrKey === "string"
      ? Zotero?.Items?.getByLibraryAndKey?.(libID, itemOrKey)
      : itemOrKey;

  if (!item || item.deleted) {
    return {
      itemKey: String(itemOrKey || ""),
      title: "",
      attachmentKey: "",
      attachmentTitle: "",
      charCount: 0,
      pageCount: 0,
      source: "empty",
      text: "",
    };
  }

  const parent = item.isRegularItem?.()
    ? item
    : item.parentItemID
      ? Zotero?.Items?.get?.(item.parentItemID) || item
      : item;
  const cacheKey = `${parent.key}:${maxPages}`;
  if (!forceRefresh && fullTextMemCache.has(cacheKey)) {
    return fullTextMemCache.get(cacheKey)!;
  }

  const title = safeField(parent, "title") || parent.key;
  const attIDs: number[] = parent.isRegularItem?.()
    ? parent.getAttachments?.() || []
    : [parent.id];
  const atts: any[] = (attIDs.length ? Zotero?.Items?.get?.(attIDs) || [] : []).filter(
    (a: any) => a && !a.deleted,
  );
  const pdfAtt =
    atts.find((a) => a.isPDFAttachment?.() || a.attachmentContentType === "application/pdf") ||
    atts[0] ||
    null;

  let text = "";
  let pageCount = 0;
  let source: ExtractedFullText["source"] = "empty";

  if (pdfAtt) {
    // 1. Fast path: Zotero indexed fulltext cache
    try {
      if (typeof Zotero?.Fulltext?.getItemContent === "function") {
        const cached = await Zotero.Fulltext.getItemContent(pdfAtt.id);
        if (cached?.content && String(cached.content).trim().length > 80) {
          text = String(cached.content).trim();
          source = "fulltext-cache";
        }
      }
      if (typeof Zotero?.Fulltext?.getPages === "function") {
        const pg = await Zotero.Fulltext.getPages(pdfAtt.id);
        if (pg?.total) pageCount = Number(pg.total) || 0;
      }
    } catch {
      // fall through
    }

    // 2. Direct live extraction via Zotero.PDFWorker.getFullText (works even when unindexed!)
    if (!text && typeof Zotero?.PDFWorker?.getFullText === "function" && (pdfAtt.isPDFAttachment?.() || pdfAtt.attachmentContentType === "application/pdf")) {
      try {
        const res = await Zotero.PDFWorker.getFullText(pdfAtt.id, maxPages, true);
        if (res?.text && String(res.text).trim()) {
          text = String(res.text).trim();
          pageCount = Number(res.totalPages || res.extractedPages || pageCount || 0);
          source = "pdf-worker";
        } else if (typeof res === "string" && res.trim()) {
          text = res.trim();
          source = "pdf-worker";
        }
      } catch {
        // fall through
      }
    }

    // 3. Fallback: attachmentText getter if available
    if (!text) {
      try {
        const raw = await pdfAtt.attachmentText;
        if (raw && String(raw).trim()) {
          text = String(raw).trim();
          source = "fulltext-cache";
        }
      } catch {
        // ignore
      }
    }
  }

  // 4. Graceful fallback to abstract + annotations + child notes so extraction never comes back blank
  if (!text) {
    const parts: string[] = [];
    const abs = safeField(parent, "abstractNote");
    if (abs) parts.push(`【摘要】\n${abs}`);
    for (const a of atts) {
      for (const ann of a.getAnnotations?.() || []) {
        if (ann && !ann.deleted && (ann.annotationText || ann.annotationComment)) {
          parts.push(
            `【批注 p.${ann.annotationPageLabel || "?"}】${ann.annotationText || ""}${ann.annotationComment ? `（评论：${ann.annotationComment}）` : ""}`,
          );
        }
      }
    }
    for (const nid of parent.getNotes?.() || []) {
      const n = Zotero?.Items?.get?.(nid);
      if (n && !n.deleted) {
        const plain = stripHtmlToText(String(n.getNote?.() || ""));
        if (plain) parts.push(`【笔记】\n${plain}`);
      }
    }
    if (parts.length) {
      text = parts.join("\n\n");
      source = "abstract-fallback";
    }
  }

  const out: ExtractedFullText = {
    itemKey: String(parent.key),
    title,
    attachmentKey: pdfAtt ? String(pdfAtt.key || "") : "",
    attachmentTitle: pdfAtt ? safeField(pdfAtt, "title") || String(pdfAtt.attachmentFilename || "PDF") : "",
    charCount: text.length,
    pageCount,
    source,
    text,
  };
  if (text) fullTextMemCache.set(cacheKey, out);
  return out;
}

/**
 * Smart bilingual heuristic extractor for Literature Comparison Matrix columns.
 * Works 100% offline on Abstract + PDF Full Text + Annotations!
 */
export function extractHeuristicMatrixFields(input: {
  title: string;
  abstractNote: string;
  fullText: string;
  annotationsText: string;
  columns: string[];
}): Record<string, string> {
  const fullCorpus = `${input.title}\n${input.abstractNote}\n${input.annotationsText}\n${input.fullText.slice(0, 18000)}`;
  // Exclude paper title when picking body sentences so the title itself is never mistaken for an intervention/outcome sentence;
  // split both Chinese punctuation (no trailing space!) and English sentence boundaries cleanly.
  const bodyCorpus = `${input.abstractNote}\n${input.annotationsText}\n${input.fullText.slice(0, 18000)}`
    .replace(/【[^】]{1,24}】/g, " ");
  const sentences = bodyCorpus
    .replace(/\r\n/g, "\n")
    .split(/(?<=[。！？；\n])|(?<=[.!?])\s+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 8 && s.length <= 360 && s.toLowerCase() !== input.title.trim().toLowerCase());

  const cleanPrefix = (s: string) =>
    s.replace(/^(?:limitations?|results?|conclusions?|methods?|design|intervention|primary\s+(?:outcome|endpoint)|研究局限|局限性?|主要结果|主要结局|研究设计(?:与方法)?|干预\/暴露)\s*[:：]\s*/i, "").trim();

  const pickSentence = (re: RegExp, avoid?: string, fallback = ""): string => {
    const distinctHit = avoid
      ? sentences.find((s) => re.test(s) && cleanPrefix(s).slice(0, 150) !== avoid)
      : null;
    const hit = distinctHit || sentences.find((s) => re.test(s));
    return hit ? cleanPrefix(hit).slice(0, 150) : fallback;
  };

  // Detect study design (check title + body)
  let design = "";
  const designPatterns: Array<[RegExp, string]> = [
    [/meta-analysis|systematic review|系统综述|系统评价|荟萃分析|Meta\s*分析/i, "系统综述 / Meta 分析"],
    [/randomized controlled trial|randomised|\bRCT\b|随机对照/i, "随机对照试验 (RCT)"],
    [/prospective.*multicenter.*cohort|前瞻性多中心队列/i, "前瞻性多中心队列"],
    [/multicenter.*cohort|multi-centre.*cohort|多中心.*队列/i, "多中心队列研究"],
    [/prospective.*cohort|前瞻性.*队列/i, "前瞻性队列研究"],
    [/retrospective.*cohort|回顾性.*队列|回顾分析/i, "回顾性队列研究"],
    [/case-control|病例对照/i, "病例对照研究"],
    [/cross-sectional|横断面/i, "横断面研究"],
    [/guideline|consensus|临床指南|专家共识/i, "指南 / 专家共识"],
    [/cohort|队列/i, "队列研究"],
    [/trial|clinical study|临床研究/i, "临床研究"],
  ];
  for (const [re, label] of designPatterns) {
    if (re.test(fullCorpus)) {
      design = label;
      break;
    }
  }

  // Detect sample size
  let sampleSize = "";
  const nPatterns = [
    /\b[Nn]\s*=\s*(\d{1,3}(?:,\d{3})+|\d{2,7})\b/,
    /(?:纳入|共纳入|入组|招募|包含)\s*(\d{1,3}(?:,\d{3})+|\d{1,6})\s*(?:例|名|位|篇|项)/,
    /\b(?:enrolled|included|recruited|analyzed|analysed|total of)\s+(\d{1,3}(?:,\d{3})+|\d{2,7})\s+(?:patients|participants|subjects|adults|studies|trials|cases)\b/i,
    /(\d{1,3}(?:,\d{3})+|\d{2,6})\s+(?:patients|participants|subjects|studies|trials)\b/i,
  ];
  for (const re of nPatterns) {
    const m = fullCorpus.match(re);
    if (m?.[0]) {
      sampleSize = m[0].trim().slice(0, 60);
      break;
    }
  }

  // Detect intervention / exposure
  const intervention = pickSentence(
    /assigned to|treated with|received|targeting|protocolized|intervention|exposure|guided resuscitation|guided therapy|暴露因素|干预|治疗组|实验组|治疗方案|目标导向|策略/i,
  );

  // Detect primary outcome & effect size (prefer distinct sentence from intervention when fulltext provides both!)
  const outcome =
    pickSentence(/\b(?:OR|HR|RR|aOR|aHR|MD|SMD)\b[\s:=]*\d+\.\d+|95%\s*CI|p\s*[<=>]\s*0\.\d+|primary outcome|primary endpoint|主要结局|主要终点|主要结果|死亡率.*显著|生存率.*显著/i, intervention) ||
    pickSentence(/results?:|conclusion:|mortality|结果|结论/i, intervention);

  // Detect limitations
  const limitation = pickSentence(
    /limitation|confounding|blinded|blinding|heterogeneity|single-center|bias|cannot be excluded|sample size was small|局限|偏倚|混杂|单中心|异质性|盲法|不足/i,
    outcome,
  );

  const out: Record<string, string> = {};
  for (const col of input.columns) {
    if (/设计|design|类型/i.test(col)) out[col] = design || "待核查";
    else if (/样本|sample|\bN\b|人数|例数/i.test(col)) out[col] = sampleSize || "待从正文核对";
    else if (/干预|暴露|intervention|exposure|方法|方案/i.test(col)) out[col] = intervention;
    else if (/结局|结果|效应|终点|outcome|result|effect/i.test(col)) out[col] = outcome;
    else if (/局限|偏倚|风险|limitation|bias|risk/i.test(col)) out[col] = limitation;
    else {
      const escaped = col.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out[col] = pickSentence(new RegExp(escaped, "i"));
    }
  }
  return out;
}

/**
 * Inspects Zotero's live active selection & open PDF Reader tab right now.
 */
export function getLiveZoteroContext(): LiveZoteroContext {
  const ctx: LiveZoteroContext = {
    selectedCount: 0,
    selectedKeys: [],
    selectedTitles: [],
    readerItemKey: null,
    readerTitle: null,
    readerAttachmentID: null,
    collectionKey: null,
    collectionName: null,
  };
  try {
    const pane = Zotero?.getActiveZoteroPane?.();
    const sel: any[] = pane?.getSelectedItems?.() || [];
    const regular = sel.filter((i) => i && !i.deleted && (i.isRegularItem?.() || i.parentItemID));
    const parents = regular
      .map((i) => (i.isRegularItem?.() ? i : Zotero?.Items?.get?.(i.parentItemID)))
      .filter((i) => i && !i.deleted && i.isRegularItem?.());
    const seen = new Set<string>();
    for (const p of parents) {
      if (seen.has(p.key)) continue;
      seen.add(p.key);
      ctx.selectedKeys.push(String(p.key));
      ctx.selectedTitles.push(safeField(p, "title") || String(p.key));
    }
    ctx.selectedCount = ctx.selectedKeys.length;

    const col = pane?.getSelectedCollection?.();
    if (col && !col.deleted) {
      ctx.collectionKey = String(col.key);
      ctx.collectionName = String(col.name || col.key);
    }

    const tabs = Zotero?.getMainWindow?.()?.Zotero_Tabs;
    const selectedTabID = tabs?.selectedID;
    if (selectedTabID && typeof Zotero?.Reader?.getByTabID === "function") {
      const reader = Zotero.Reader.getByTabID(selectedTabID);
      if (reader) {
        const att = reader._item || (reader.itemID ? Zotero?.Items?.get?.(reader.itemID) : null);
        const parent = att?.parentItemID ? Zotero?.Items?.get?.(att.parentItemID) : att;
        if (parent) {
          ctx.readerItemKey = String(parent.key || "");
          ctx.readerTitle = safeField(parent, "title") || String(parent.key || "PDF");
          ctx.readerAttachmentID = att?.id ?? null;
        }
      }
    }
  } catch {
    // ignore
  }
  return ctx;
}

/**
 * Better-Notes-style idempotent sync: creates or updates a single linked Zotero Note
 * for the project (tagged `#Rho笔记同步` + `#项目:<name>`) without creating duplicates!
 */
export async function syncNoteToZotero(
  proj: ResearchProject,
  title: string,
  markdownContent: string,
  existingNoteKey?: string | null,
): Promise<{ key: string; id: number; updated: boolean }> {
  const libID = Zotero.Libraries.userLibraryID;
  let note: any = null;
  let updated = false;

  if (existingNoteKey) {
    const found = Zotero.Items.getByLibraryAndKey(libID, existingNoteKey);
    if (found && !found.deleted && found.isNote?.()) {
      note = found;
      updated = true;
    }
  }

  if (!note) {
    note = new Zotero.Item("note");
    note.libraryID = libID;
  }

  const htmlLines: string[] = [`<h1>${escapeHtml(title)}</h1>`];
  for (const rawLine of String(markdownContent || "").replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.trimEnd();
    if (/^###\s+/.test(line)) htmlLines.push(`<h3>${escapeHtml(line.replace(/^###\s+/, ""))}</h3>`);
    else if (/^##\s+/.test(line)) htmlLines.push(`<h2>${escapeHtml(line.replace(/^##\s+/, ""))}</h2>`);
    else if (/^#\s+/.test(line)) htmlLines.push(`<h1>${escapeHtml(line.replace(/^#\s+/, ""))}</h1>`);
    else if (/^>\s?/.test(line)) htmlLines.push(`<blockquote>${escapeHtml(line.replace(/^>\s?/, ""))}</blockquote>`);
    else if (/^[-*]\s+/.test(line)) htmlLines.push(`<p>• ${escapeHtml(line.replace(/^[-*]\s+/, ""))}</p>`);
    else if (line.trim()) htmlLines.push(`<p>${escapeHtml(line)}</p>`);
  }
  htmlLines.push(`<hr/><p><em>同步自 Zotero-Rho-research 项目「${escapeHtml(proj.name)}」· ${new Date().toLocaleString("zh-CN")}</em></p>`);

  note.setNote(htmlLines.join("\n"));
  note.addTag("Rho研究同步");
  note.addTag(`Rho:${proj.name.slice(0, 32)}`);
  await note.saveTx();
  return { key: String(note.key), id: Number(note.id), updated };
}

/**
 * Batch tag all Zotero items linked to a project so users can filter them natively in Zotero's tag selector.
 */
export async function batchTagProjectItems(itemKeys: string[], tagName: string): Promise<number> {
  const cleanTag = String(tagName || "").trim();
  if (!cleanTag || !itemKeys.length) return 0;
  const libID = Zotero.Libraries.userLibraryID;
  let count = 0;
  for (const k of itemKeys) {
    const it = Zotero.Items.getByLibraryAndKey(libID, k);
    if (it && !it.deleted) {
      it.addTag(cleanTag);
      await it.saveTx();
      count++;
    }
  }
  return count;
}

/**
 * Harvests all PDF highlight/comment annotations for an item and returns clip payloads.
 */
export function harvestItemAnnotations(itemKey: string): Array<{
  itemKey: string;
  citationKey: string;
  itemTitle: string;
  attachmentKey: string;
  annotationKey: string;
  pageLabel: string;
  color: string;
  type: string;
  text: string;
  comment: string;
}> {
  const libID = Zotero?.Libraries?.userLibraryID;
  const item = Zotero?.Items?.getByLibraryAndKey?.(libID, itemKey);
  if (!item || item.deleted) return [];
  const parent = item.isRegularItem?.() ? item : Zotero?.Items?.get?.(item.parentItemID) || item;
  const date = safeField(parent, "date");
  const citeKey = buildCitationKey(
    {
      key: String(parent.key),
      creators: parent.getCreators?.() || [],
      year: extractYear(date),
      date,
      title: safeField(parent, "title"),
      extra: safeField(parent, "extra"),
    },
    getSettings().citeKeyFormat,
  );
  const title = safeField(parent, "title") || String(parent.key);
  const attIDs: number[] = parent.getAttachments?.() || [];
  const out: ReturnType<typeof harvestItemAnnotations> = [];
  for (const att of attIDs.length ? Zotero?.Items?.get?.(attIDs) || [] : []) {
    if (!att || att.deleted) continue;
    for (const ann of att.getAnnotations?.() || []) {
      if (!ann || ann.deleted) continue;
      const text = String(ann.annotationText || "");
      const comment = String(ann.annotationComment || "");
      if (!text && !comment) continue;
      out.push({
        itemKey: String(parent.key),
        citationKey: citeKey,
        itemTitle: title,
        attachmentKey: String(att.key),
        annotationKey: String(ann.key),
        pageLabel: String(ann.annotationPageLabel || ""),
        color: String(ann.annotationColor || "#ffd400"),
        type: String(ann.annotationType || "highlight"),
        text,
        comment,
      });
    }
  }
  return out;
}

/**
 * Registers a debounced Zotero.Notifier observer so any new PDF highlight, item edit,
 * note edit, or collection change automatically soft-refreshes open Rho views!
 */
export function registerZoteroNotifier(onChanged: () => void): void {
  unregisterZoteroNotifier();
  if (!Zotero?.Notifier?.registerObserver) return;
  try {
    const observer = {
      notify: (_event: string, _type: string, _ids: Array<number | string>) => {
        if (isInternalCollectionSync()) return;
        fullTextMemCache.clear();
        if (notifierTimer) clearTimeout(notifierTimer);
        notifierTimer = setTimeout(() => {
          notifierTimer = null;
          try {
            onChanged();
          } catch {
            // ignore
          }
        }, 380);
      },
    };
    notifierID = Zotero.Notifier.registerObserver(
      observer,
      ["item", "collection", "collection-item", "item-tag"],
      "zoteroRhoResearchNotifier",
    );
  } catch (err) {
    Zotero.debug(`Zotero-Rho-research Notifier registration failed: ${err}`);
  }
}

export function unregisterZoteroNotifier(): void {
  if (notifierTimer) {
    clearTimeout(notifierTimer);
    notifierTimer = null;
  }
  if (notifierID && Zotero?.Notifier?.unregisterObserver) {
    try {
      Zotero.Notifier.unregisterObserver(notifierID);
    } catch {
      // ignore
    }
  }
  notifierID = null;
}
