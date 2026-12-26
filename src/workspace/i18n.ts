import type { FileCategory } from "./context";
import { getPlugin } from "./context";

export type ActiveUiLang = "zh" | "en";

const LANG_STORAGE_KEY = "zotero-rho-lang-v1";
const LANG_PREF_KEY = "extensions.zotero.rhoZotero.uiLang";

let cachedLang: ActiveUiLang | null = null;

export function getUiLang(): ActiveUiLang {
  if (cachedLang) return cachedLang;
  try {
    const plugin = getPlugin();
    const eff = plugin?.native?.getEffectiveUiLang?.();
    if (eff === "en" || eff === "zh") {
      cachedLang = eff;
      return eff;
    }
    const raw = String(plugin?.native?.getSettings?.()?.uiLang || "").toLowerCase();
    if (raw === "en") { cachedLang = "en"; return "en"; }
    if (raw === "zh") { cachedLang = "zh"; return "zh"; }
  } catch {
    // ignore
  }
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === "en" || saved === "zh") {
      cachedLang = saved;
      return cachedLang;
    }
  } catch {
    // ignore
  }
  cachedLang = "zh";
  return "zh";
}

export function syncUiLangFromHost(): ActiveUiLang {
  cachedLang = null;
  const lang = getUiLang();
  try {
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  } catch {
    // ignore
  }
  return lang;
}

export function setUiLang(lang: ActiveUiLang): void {
  cachedLang = lang;
  try {
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // ignore
  }
  try {
    const plugin = getPlugin();
    plugin?.native?.setPref?.(LANG_PREF_KEY, lang);
    plugin?.actions?.onLanguageChanged?.(lang);
  } catch {
    // ignore
  }
}

export function isEn(): boolean {
  return getUiLang() === "en";
}

/** Concise bilingual string selector driven by the active UI language (`zh` | `en`). */
export function L(zh: string, en: string): string {
  return getUiLang() === "en" ? en : zh;
}

export function branchStatusLabel(status: string): string {
  const en = isEn();
  switch (status) {
    case "active": return en ? "Active" : "进行中";
    case "accepted": return en ? "Accepted" : "已接纳";
    case "parked": return en ? "Parked" : "已搁置";
    case "trashed": return en ? "Trashed" : "回收站";
    default: return status;
  }
}

export function handoffStatusLabel(status: string): string {
  const en = isEn();
  switch (status) {
    case "pending": return en ? "Pending" : "待审阅";
    case "accepted": return en ? "Accepted" : "已接纳";
    case "revision_requested": return en ? "Changes Requested" : "需修改";
    default: return status;
  }
}

export function skillStatusLabel(status: string): string {
  const en = isEn();
  switch (status) {
    case "draft": return en ? "Draft" : "草稿";
    case "approved": return en ? "Approved" : "已通过";
    case "needs_revision": return en ? "Needs Revision" : "需修改";
    default: return status;
  }
}

export function fileKindLabel(kind: string): string {
  const en = isEn();
  switch (kind) {
    case "markdown": return en ? "Doc" : "文档";
    case "code": return en ? "Code" : "代码";
    case "table": return en ? "Table" : "表格";
    case "docx": return "Word";
    case "image": return en ? "Image" : "图片";
    case "pdf": return "PDF";
    case "text": return en ? "Text" : "文本";
    default: return en ? "File" : "文件";
  }
}

export function mediaStatusLabel(status: string): string {
  const en = isEn();
  switch (status) {
    case "open": return en ? "Open" : "待处理";
    case "accepted": return en ? "Accepted" : "已接纳";
    case "resolved": return en ? "Resolved" : "已解决";
    default: return status;
  }
}

export function msStatusLabel(status: string): string {
  const en = isEn();
  switch (status) {
    case "builtin": return en ? "Built-in Draft" : "内置草稿";
    case "available": return en ? "On Disk" : "磁盘可用";
    case "missing": return en ? "Missing on Disk" : "磁盘缺失";
    default: return status;
  }
}

export function timelineKindLabel(kind: string): string {
  const en = isEn();
  switch (kind) {
    case "project": return en ? "Project" : "项目";
    case "paper": return en ? "Paper" : "文献";
    case "branch": return en ? "Branch" : "分支";
    case "handoff": return en ? "Handoff" : "交接";
    case "file": return en ? "File" : "文件";
    case "docx": return en ? "DOCX" : "文档";
    case "run": return en ? "Run" : "运行";
    case "clip": return en ? "Clip" : "剪藏";
    case "skill": return en ? "Skill" : "技能";
    case "export": return en ? "Export" : "导出";
    default: return kind;
  }
}

export function categoryLabel(cat: FileCategory): string {
  const en = isEn();
  switch (cat) {
    case "all": return en ? "All" : "全部";
    case "data": return en ? "Data" : "数据";
    case "code": return en ? "Code" : "代码";
    case "results": return en ? "Results & Figures" : "结果与图表";
    case "manuscript": return en ? "Manuscript" : "终稿";
    case "notes": return en ? "Notes" : "笔记";
    case "references": return en ? "References" : "参考文献";
  }
}

export function relativeTimeLabel(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const min = Math.max(0, Math.round((Date.now() - t) / 60000));
  const en = isEn();
  if (min < 1) return en ? "just now" : "刚刚";
  if (min < 60) return en ? `${min}m ago` : `${min}分钟前`;
  const hr = Math.round(min / 60);
  if (hr < 24) return en ? `${hr}h ago` : `${hr}小时前`;
  const day = Math.round(hr / 24);
  if (day < 30) return en ? `${day}d ago` : `${day}天前`;
  const d = new Date(t);
  return en
    ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
    : `${d.getMonth() + 1}月${d.getDate()}日`;
}
