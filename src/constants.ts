declare const Zotero: any;

export const ADDON_ID = "rho-zotero@yulab-smu.top";
export const ADDON_REF = "zoteroRhoResearch";
export const ADDON_NAME = "Zotero-Rho-research";
export const ADDON_VERSION = "3.3.0";
export const ADDON_HOMEPAGE = "https://github.com/lineex/Zotero-Rho-research";
export const PREFS_PREFIX = "extensions.zotero.rhoZotero";
export const BRIDGE_BASE_URL = "http://127.0.0.1:23119/rho-research";
export const MCP_URL = "http://127.0.0.1:23119/mcp";
export const WORKSPACE_URL = `chrome://${ADDON_REF}/content/workspace.html`;

export const ICON_SVG = `chrome://${ADDON_REF}/content/icons/icon.svg`;
export const ICON_MONO = `chrome://${ADDON_REF}/content/icons/icon-monochrome.svg`;
export const ICON_48 = `chrome://${ADDON_REF}/content/icons/icon-48.png`;

export const PREF_KEYS = {
  openMode: `${PREFS_PREFIX}.openMode`,
  uiLang: `${PREFS_PREFIX}.uiLang`,
  rootCollectionName: `${PREFS_PREFIX}.rootCollectionName`,
  rootCollectionKey: `${PREFS_PREFIX}.rootCollectionKey`,
  autoSyncCollectionTree: `${PREFS_PREFIX}.autoSyncCollectionTree`,
  includeAnnotations: `${PREFS_PREFIX}.includeAnnotations`,
  includeNotes: `${PREFS_PREFIX}.includeNotes`,
  includeAttachmentPaths: `${PREFS_PREFIX}.includeAttachmentPaths`,
  includeFrontmatter: `${PREFS_PREFIX}.includeFrontmatter`,
  citeKeyFormat: `${PREFS_PREFIX}.citeKeyFormat`,
  defaultStyle: `${PREFS_PREFIX}.defaultStyle`,
  showItemPane: `${PREFS_PREFIX}.showItemPane`,
  showCustomColumn: `${PREFS_PREFIX}.showCustomColumn`,
  sidePanelOpen: `${PREFS_PREFIX}.sidePanelOpen`,
  showToolbarButton: `${PREFS_PREFIX}.showToolbarButton`,
  enableReaderActions: `${PREFS_PREFIX}.enableReaderActions`,
  enableShortcuts: `${PREFS_PREFIX}.enableShortcuts`,
  aiEnabled: `${PREFS_PREFIX}.aiEnabled`,
  aiBaseURL: `${PREFS_PREFIX}.aiBaseURL`,
  aiApiKey: `${PREFS_PREFIX}.aiApiKey`,
  aiModel: `${PREFS_PREFIX}.aiModel`,
  rscriptPath: `${PREFS_PREFIX}.rscriptPath`,
  pythonPath: `${PREFS_PREFIX}.pythonPath`,
  codexPath: `${PREFS_PREFIX}.codexPath`,
  agyPath: `${PREFS_PREFIX}.agyPath`,
  agyMode: `${PREFS_PREFIX}.agyMode`,
  codexSandbox: `${PREFS_PREFIX}.codexSandbox`,
  cliAgentCmd: `${PREFS_PREFIX}.cliAgentCmd`,
  bridgeEnabled: `${PREFS_PREFIX}.bridgeEnabled`,
  bridgeAllowWrites: `${PREFS_PREFIX}.bridgeAllowWrites`,
  bridgeToken: `${PREFS_PREFIX}.bridgeToken`,
  mcpEnabled: `${PREFS_PREFIX}.mcpEnabled`,
} as const;

export type OpenMode = "tab" | "window";
export type CiteKeyFormat = "authorYear" | "authorYearTitle" | "zoteroKey";
export type UiLang = "auto" | "en" | "zh";

export interface PluginSettings {
  openMode: OpenMode;
  uiLang: UiLang;
  rootCollectionName: string;
  rootCollectionKey: string;
  autoSyncCollectionTree: boolean;
  includeAnnotations: boolean;
  includeNotes: boolean;
  includeAttachmentPaths: boolean;
  includeFrontmatter: boolean;
  citeKeyFormat: CiteKeyFormat;
  defaultStyle: string;
  showItemPane: boolean;
  showCustomColumn: boolean;
  sidePanelOpen: boolean;
  showToolbarButton: boolean;
  enableReaderActions: boolean;
  enableShortcuts: boolean;
  aiEnabled: boolean;
  aiBaseURL: string;
  aiApiKey: string;
  aiModel: string;
  rscriptPath: string;
  pythonPath: string;
  codexPath: string;
  agyPath: string;
  agyMode: "auto" | "accept-edits" | "plan";
  codexSandbox: "workspace-write" | "read-only";
  cliAgentCmd: string;
  bridgeEnabled: boolean;
  bridgeAllowWrites: boolean;
  bridgeToken: string;
  mcpEnabled: boolean;
}

export function getPref<T>(key: string, fallback: T): T {
  try {
    const val = Zotero.Prefs.get(key, true);
    return val === undefined || val === null ? fallback : (val as T);
  } catch {
    return fallback;
  }
}

export function setPref(key: string, value: string | number | boolean): void {
  Zotero.Prefs.set(key, value, true);
}

export function getEffectiveUiLang(): "zh" | "en" {
  const raw = String(getPref(PREF_KEYS.uiLang, "zh") || "zh").toLowerCase();
  if (raw === "en") return "en";
  if (raw === "zh") return "zh";
  try {
    const appLoc = String(
      (globalThis as any)?.Services?.locale?.appLocaleAsBCP47 ||
        (typeof Zotero !== "undefined" ? Zotero?.locale : "") ||
        (globalThis as any)?.navigator?.language ||
        "zh-CN",
    ).toLowerCase();
    return appLoc.startsWith("zh") ? "zh" : "en";
  } catch {
    return "zh";
  }
}

export function getSettings(): PluginSettings {
  const modeRaw = String(getPref(PREF_KEYS.openMode, "tab"));
  const langRaw = String(getPref(PREF_KEYS.uiLang, "zh") || "zh").toLowerCase();
  const fmtRaw = String(getPref(PREF_KEYS.citeKeyFormat, "authorYear"));
  return {
    openMode: modeRaw === "window" ? "window" : "tab",
    uiLang: langRaw === "en" || langRaw === "auto" ? (langRaw as UiLang) : "zh",
    rootCollectionName: String(getPref(PREF_KEYS.rootCollectionName, "Rho-research") || "Rho-research").trim() || "Rho-research",
    rootCollectionKey: String(getPref(PREF_KEYS.rootCollectionKey, "") || "").trim(),
    autoSyncCollectionTree: Boolean(getPref(PREF_KEYS.autoSyncCollectionTree, true)),
    includeAnnotations: Boolean(getPref(PREF_KEYS.includeAnnotations, true)),
    includeNotes: Boolean(getPref(PREF_KEYS.includeNotes, true)),
    includeAttachmentPaths: Boolean(getPref(PREF_KEYS.includeAttachmentPaths, true)),
    includeFrontmatter: Boolean(getPref(PREF_KEYS.includeFrontmatter, true)),
    citeKeyFormat:
      fmtRaw === "authorYearTitle" || fmtRaw === "zoteroKey" ? fmtRaw : "authorYear",
    defaultStyle: String(
      getPref(PREF_KEYS.defaultStyle, "http://www.zotero.org/styles/apa") ||
        "http://www.zotero.org/styles/apa",
    ),
    showItemPane: Boolean(getPref(PREF_KEYS.showItemPane, true)),
    showCustomColumn: Boolean(getPref(PREF_KEYS.showCustomColumn, true)),
    sidePanelOpen: Boolean(getPref(PREF_KEYS.sidePanelOpen, false)),
    showToolbarButton: Boolean(getPref(PREF_KEYS.showToolbarButton, true)),
    enableReaderActions: Boolean(getPref(PREF_KEYS.enableReaderActions, true)),
    enableShortcuts: Boolean(getPref(PREF_KEYS.enableShortcuts, true)),
    aiEnabled: Boolean(getPref(PREF_KEYS.aiEnabled, false)),
    aiBaseURL: String(getPref(PREF_KEYS.aiBaseURL, "https://api.openai.com/v1") || "").trim(),
    aiApiKey: String(getPref(PREF_KEYS.aiApiKey, "") || "").trim(),
    aiModel: String(getPref(PREF_KEYS.aiModel, "gpt-4o-mini") || "gpt-4o-mini").trim(),
    rscriptPath: String(getPref(PREF_KEYS.rscriptPath, "") || "").trim(),
    pythonPath: String(getPref(PREF_KEYS.pythonPath, "") || "").trim(),
    codexPath: String(getPref(PREF_KEYS.codexPath, "") || "").trim(),
    agyPath: String(getPref(PREF_KEYS.agyPath, "") || "").trim(),
    agyMode: (() => {
      const m = String(getPref(PREF_KEYS.agyMode, "auto") || "auto");
      return m === "accept-edits" || m === "plan" ? m : "auto";
    })(),
    codexSandbox: String(getPref(PREF_KEYS.codexSandbox, "workspace-write")) === "read-only"
      ? "read-only"
      : "workspace-write",
    cliAgentCmd: String(getPref(PREF_KEYS.cliAgentCmd, "") || "").trim(),
    bridgeEnabled: Boolean(getPref(PREF_KEYS.bridgeEnabled, false)),
    bridgeAllowWrites: Boolean(getPref(PREF_KEYS.bridgeAllowWrites, false)),
    bridgeToken: String(getPref(PREF_KEYS.bridgeToken, "") || "").trim(),
    mcpEnabled: Boolean(getPref(PREF_KEYS.mcpEnabled, false)),
  };
}
