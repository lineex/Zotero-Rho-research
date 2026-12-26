import { ADDON_VERSION, getSettings } from "./constants";
import {
  buildFallbackBibTeX,
  buildTimestampSlug,
  formatMarkdownCard,
  formatResearchBundle,
  sanitizeFileSegment,
  SerializedItem,
} from "./core/index";
import { getString } from "./locale";
import { serializeItems } from "./serializer";
import { showToast } from "./toast";

declare const Zotero: any;
declare const Components: any;
declare const ChromeUtils: any;
declare const Services: any;
declare const IOUtils: any;
declare const PathUtils: any;

function getTopWindow(parentWin?: Window): any {
  if (parentWin) return parentWin;
  try {
    const recent = Services?.wm?.getMostRecentWindow?.(null);
    if (recent && !recent.closed) return recent;
  } catch {
    // ignore
  }
  return Zotero.getMainWindow?.() || null;
}

function createFilePicker(): { isZoteroWrapper: boolean; fp: any } {
  try {
    const mod = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
    if (mod?.FilePicker) {
      return { isZoteroWrapper: true, fp: new mod.FilePicker() };
    }
  } catch {
    // Fallback to raw nsIFilePicker
  }
  return {
    isZoteroWrapper: false,
    fp: Components.classes["@mozilla.org/filepicker;1"].createInstance(
      Components.interfaces.nsIFilePicker,
    ),
  };
}

function sanitizeFilterMask(mask: string): string {
  // Windows nsIFilePicker requires "*.ext" tokens separated by "; " (never bare names like "Rscript")
  const tokens = String(mask || "")
    .split(/[;,]/)
    .map((t) => t.trim())
    .filter((t) => t === "*.*" || t === "*" || /^\*\.[A-Za-z0-9_-]+$/.test(t));
  return tokens.length ? tokens.join("; ") : "*.*";
}

async function openPickerDialog(
  wrapper: { isZoteroWrapper: boolean; fp: any },
): Promise<{ ok: boolean; path: string | null; leafName: string }> {
  if (wrapper.isZoteroWrapper) {
    const rv = await wrapper.fp.show();
    const ok = rv === wrapper.fp.returnOK || rv === wrapper.fp.returnReplace;
    if (!ok || !wrapper.fp.file) return { ok: false, path: null, leafName: "" };
    const p = PathUtils.normalize(String(wrapper.fp.file));
    return { ok: true, path: p, leafName: PathUtils.filename(p) };
  }
  const fp = wrapper.fp;
  const rv: number = await new Promise((resolve) => fp.open((res: number) => resolve(res)));
  const ok =
    rv === Components.interfaces.nsIFilePicker.returnOK ||
    rv === Components.interfaces.nsIFilePicker.returnReplace;
  if (!ok || !fp.file) return { ok: false, path: null, leafName: "" };
  return { ok: true, path: String(fp.file.path), leafName: String(fp.file.leafName || PathUtils.filename(fp.file.path)) };
}

export type ExportFormat = "json" | "md" | "bibtex" | "citekey";

const BIBTEX_TRANSLATOR_ID = "9cb70025-a888-4a29-a210-93ec52da40d4";

export function copyToClipboard(text: string): void {
  const clipboard = Components.classes[
    "@mozilla.org/widget/clipboardhelper;1"
  ].getService(Components.interfaces.nsIClipboardHelper);
  clipboard.copyString(text);
}

export async function exportBibTeX(rawItems: any[], serialized: SerializedItem[]): Promise<string> {
  const exportable = (rawItems || []).filter((i) => i && !i.isFeedItem?.());
  if (!exportable.length) return "";
  try {
    const translator = new Zotero.Translate.Export();
    translator.setItems(exportable);
    translator.setTranslator(BIBTEX_TRANSLATOR_ID);
    const out = await translator.translate();
    if (typeof out === "string" && out.trim()) return out;
  } catch (err) {
    Zotero.debug(`Zotero-Rho-research BibTeX fallback: ${err}`);
  }
  return buildFallbackBibTeX(serialized);
}

export async function formatExport(
  rawItems: any[],
  format: ExportFormat,
  context: { collectionName?: string } = {},
): Promise<{ content: string; ext: string; items: SerializedItem[] }> {
  const settings = getSettings();
  const items = await serializeItems(rawItems);
  if (format === "json") {
    const bundle = formatResearchBundle(items, {
      pluginVersion: ADDON_VERSION,
      zoteroVersion: String(Zotero.version || ""),
      collectionName: context.collectionName,
    });
    return { content: JSON.stringify(bundle, null, 2) + "\n", ext: "json", items };
  }
  if (format === "md") {
    const cards = items.map((item) =>
      formatMarkdownCard(item, { includeFrontmatter: settings.includeFrontmatter }),
    );
    const header = context.collectionName
      ? `# Collection: ${context.collectionName}\n\n_Exported ${items.length} item(s) via Zotero-Rho-research._\n\n---\n\n`
      : "";
    return { content: header + cards.join("\n---\n\n"), ext: "md", items };
  }
  if (format === "bibtex") {
    const bib = await exportBibTeX(rawItems, items);
    return { content: bib, ext: "bib", items };
  }
  const keys = items.map((i) => `[@${i.citationKey}]`).join("; ");
  return { content: keys, ext: "txt", items };
}

export function getSelectedRawItems(): any[] {
  try {
    return Zotero.getActiveZoteroPane?.()?.getSelectedItems?.() || [];
  } catch {
    return [];
  }
}

export function getSelectedCollection(): any | null {
  try {
    return Zotero.getActiveZoteroPane?.()?.getSelectedCollection?.() || null;
  } catch {
    return null;
  }
}

export async function copyItemsFormatted(
  rawItems: any[],
  format: ExportFormat,
  collectionName?: string,
): Promise<boolean> {
  if (!rawItems.length) {
    showToast(getString("toast-no-selection", undefined, "请先选择一个或多个 Zotero 条目。"), "info");
    return false;
  }
  try {
    const { content, items } = await formatExport(rawItems, format, { collectionName });
    copyToClipboard(content);
    const toastMap: Record<ExportFormat, [string, string]> = {
      json: ["toast-copied-json", `已复制 ${items.length} 条文献为研究 JSON (v2)。`],
      md: ["toast-copied-md", `已复制 ${items.length} 条文献为 Markdown 文献卡。`],
      bibtex: ["toast-copied-bib", `已复制 ${items.length} 条文献为 BibTeX。`],
      citekey: ["toast-copied-citekeys", `已复制 ${items.length} 个引用键。`],
    };
    const [key, fb] = toastMap[format];
    showToast(getString(key, { count: items.length }, fb), "success");
    return true;
  } catch (err) {
    showToast(
      getString("toast-export-error", { reason: String(err) }, `操作失败：${err}`),
      "error",
      6000,
    );
    return false;
  }
}

export async function writeUTF8File(fullPath: string, content: string): Promise<void> {
  const parent = PathUtils.parent(fullPath);
  if (parent) {
    await IOUtils.makeDirectory(parent, { ignoreExisting: true, createAncestors: true });
  }
  await IOUtils.writeUTF8(fullPath, content);
}

export async function saveBinaryWithFilePicker(
  bytes: Uint8Array,
  suggestedName: string,
  filterLabel: string,
  filterMask: string,
  parentWin?: Window,
): Promise<string | null> {
  const win = getTopWindow(parentWin);
  const w = createFilePicker();
  const mode = w.isZoteroWrapper ? w.fp.modeSave : Components.interfaces.nsIFilePicker.modeSave;
  w.fp.init(w.isZoteroWrapper ? win : (win?.browsingContext || win), "保存文件", mode);
  try {
    w.fp.appendFilter(filterLabel, sanitizeFilterMask(filterMask));
  } catch {
    // ignore filter error
  }
  w.fp.appendFilters(w.isZoteroWrapper ? w.fp.filterAll : Components.interfaces.nsIFilePicker.filterAll);
  w.fp.defaultString = suggestedName;
  const picked = await openPickerDialog(w);
  if (!picked.ok || !picked.path) return null;
  await IOUtils.write(picked.path, bytes);
  showToast(
    getString("toast-saved-file", { count: 1, file: picked.leafName }, `已保存到 ${picked.path}`),
    "success",
    4500,
  );
  return picked.path;
}

export async function exportItemsWithFilePicker(
  rawItems: any[],
  format: "json" | "md" | "bibtex",
  suggestedBaseName?: string,
  collectionName?: string,
  parentWin?: Window,
): Promise<string | null> {
  if (!rawItems.length) {
    showToast(getString("toast-no-selection", undefined, "请先选择一个或多个 Zotero 条目。"), "info");
    return null;
  }
  const win = getTopWindow(parentWin);
  const w = createFilePicker();
  const extMap = {
    json: { ext: "json", filter: "*.json", label: "研究 JSON (*.json)" },
    md: { ext: "md", filter: "*.md", label: "Markdown (*.md)" },
    bibtex: { ext: "bib", filter: "*.bib", label: "BibTeX (*.bib)" },
  }[format];
  const mode = w.isZoteroWrapper ? w.fp.modeSave : Components.interfaces.nsIFilePicker.modeSave;
  w.fp.init(w.isZoteroWrapper ? win : (win?.browsingContext || win), "从 Zotero-Rho-research 导出", mode);
  try {
    w.fp.appendFilter(extMap.label, extMap.filter);
  } catch {}
  w.fp.defaultExtension = extMap.ext;
  w.fp.defaultString = `${sanitizeFileSegment(suggestedBaseName || `zotero-rho-${buildTimestampSlug()}`)}.${extMap.ext}`;

  const picked = await openPickerDialog(w);
  if (!picked.ok || !picked.path) return null;

  try {
    const { content, items } = await formatExport(rawItems, format, { collectionName });
    await writeUTF8File(picked.path, content);
    showToast(
      getString("toast-saved-file", { count: items.length, file: picked.leafName }, `已保存到 ${picked.path}`),
      "success",
      5000,
    );
    return picked.path;
  } catch (err) {
    showToast(
      getString("toast-export-error", { reason: String(err) }, `导出失败：${err}`),
      "error",
      6000,
    );
    return null;
  }
}

export async function pickFolder(title = "选择文件夹", parentWin?: Window): Promise<string | null> {
  const win = getTopWindow(parentWin);
  const w = createFilePicker();
  const mode = w.isZoteroWrapper ? w.fp.modeGetFolder : Components.interfaces.nsIFilePicker.modeGetFolder;
  w.fp.init(w.isZoteroWrapper ? win : (win?.browsingContext || win), title, mode);
  const picked = await openPickerDialog(w);
  return picked.ok ? picked.path : null;
}

export async function pickFile(
  title = "选择文件",
  filters: Array<[string, string]> = [],
  parentWin?: Window,
): Promise<string | null> {
  const win = getTopWindow(parentWin);
  const w = createFilePicker();
  const mode = w.isZoteroWrapper ? w.fp.modeOpen : Components.interfaces.nsIFilePicker.modeOpen;
  w.fp.init(w.isZoteroWrapper ? win : (win?.browsingContext || win), title, mode);
  for (const [label, mask] of filters) {
    try {
      w.fp.appendFilter(label, sanitizeFilterMask(mask));
    } catch {
      // ignore invalid platform mask
    }
  }
  w.fp.appendFilters(w.isZoteroWrapper ? w.fp.filterAll : Components.interfaces.nsIFilePicker.filterAll);
  const picked = await openPickerDialog(w);
  return picked.ok ? picked.path : null;
}

export function getCollectionRegularItems(collection: any): any[] {
  if (!collection) return [];
  const items: any[] = collection.getChildItems?.(false) || [];
  return items.filter((item) => item && !item.isFeedItem?.());
}
