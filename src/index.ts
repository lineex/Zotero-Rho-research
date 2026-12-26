import { describeBridge, registerBridgeEndpoints, unregisterBridgeEndpoints } from "./bridge";
import {
  ADDON_HOMEPAGE,
  ADDON_ID,
  ADDON_NAME,
  ADDON_REF,
  ADDON_VERSION,
  getEffectiveUiLang,
  getSettings,
  ICON_48,
  setPref,
} from "./constants";
import { formatItemsWithCSL, listCitationStyles } from "./csl";
import {
  copyItemsFormatted,
  ExportFormat,
  exportItemsWithFilePicker,
  formatExport,
  getSelectedRawItems,
  pickFile,
  pickFolder,
  saveBinaryWithFilePicker,
} from "./exporters";
import { getString, initLocale, injectWindowFTL } from "./locale";
import { getMcpStatus, registerMcpEndpoint, unregisterMcpEndpoint } from "./mcp";
import { registerReaderIntegrations, unregisterReaderIntegrations } from "./reader";
import { abortActiveAiRequest, callAiChat, callAiStream, callAiWithTools, testAiConnection } from "./runtime/aiClient";
import {
  discoverExternalSkills,
  ExternalSkillInfo,
  readExternalSkillContent,
  searchExternalSkills,
} from "./runtime/skillDiscovery";
import * as store from "./runtime/store";
import {
  autoConfigureRuntimes,
  checkRequirements,
  CliAgentTurnOptions,
  discoverRuntimes,
  interruptActiveExecution,
  runAntigravityTurn,
  runBuiltinJsCell,
  runCliAgentTurn,
  runCodexTurn,
  runConsoleCommand,
  runLocalKernelCell,
} from "./runtime/workers";
import { getCollectionsList, serializeItem, serializeItems, serializeItemsSync } from "./serializer";
import { registerProjectColumn, unregisterProjectColumn } from "./ui/customColumn";
import { registerItemPaneSection, unregisterItemPaneSection } from "./ui/itemPane";
import {
  addFallbackMenuToWindow,
  registerMenus,
  removeFallbackMenuFromWindow,
  unregisterMenus,
} from "./ui/menus";
import { initPreferencesPane } from "./ui/preferences";
import { attachSidePanel, removeSidePanel, toggleSidePanel } from "./ui/sidePanel";
import { attachToolbarButton, refreshToolbarButtons, removeToolbarButton } from "./ui/toolbar";
import { closeWorkbenchResources, openSettingsPane, openWorkbench } from "./ui/workbench";
import {
  batchTagProjectItems,
  extractHeuristicMatrixFields,
  extractItemFullText,
  getLiveZoteroContext,
  harvestItemAnnotations,
  registerZoteroNotifier,
  syncNoteToZotero,
  unregisterZoteroNotifier,
} from "./zoteroBridge";
import {
  getRootCollectionInfo,
  selectZoteroCollectionByKey,
  syncAllProjectsToZoteroTree,
  syncProjectCollectionTree,
} from "./zoteroCollectionSync";

declare const Zotero: any;

const STYLE_MARKER_ID = `${ADDON_REF}-stylesheet`;
const windowKeyHandlers = new WeakMap<Window, (ev: KeyboardEvent) => void>();
let prefsRegisteredID: string | null = null;

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = (el.tagName || "").toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable === true;
}

function attachWindowResources(win: any): void {
  if (!win?.document) return;
  injectWindowFTL(win);

  if (!win.document.getElementById(STYLE_MARKER_ID)) {
    try {
      const link = win.document.createElementNS("http://www.w3.org/1999/xhtml", "link");
      link.setAttribute("id", STYLE_MARKER_ID);
      link.setAttribute("rel", "stylesheet");
      link.setAttribute("type", "text/css");
      link.setAttribute("href", `chrome://${ADDON_REF}/content/rhoResearch.css`);
      win.document.documentElement?.appendChild(link);
    } catch {
      // ignore
    }
  }

  addFallbackMenuToWindow(win);
  attachToolbarButton(win);
  attachSidePanel(win);

  if (!windowKeyHandlers.has(win)) {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (!getSettings().enableShortcuts) return;
      if (isTypingTarget(ev.target)) return;
      if (ev.altKey && ev.shiftKey && !ev.ctrlKey && !ev.metaKey) {
        const key = (ev.key || "").toLowerCase();
        if (key === "r") {
          ev.preventDefault();
          openWorkbench();
        } else if (key === "s") {
          ev.preventDefault();
          toggleSidePanel(win);
        } else if (key === "j") {
          ev.preventDefault();
          void copyItemsFormatted(getSelectedRawItems(), "json");
        }
      }
    };
    win.addEventListener("keydown", onKeyDown, true);
    windowKeyHandlers.set(win, onKeyDown);
  }
}

function detachWindowResources(win: any): void {
  if (!win?.document) return;
  win.document.getElementById(STYLE_MARKER_ID)?.remove();
  removeFallbackMenuFromWindow(win);
  removeToolbarButton(win);
  removeSidePanel(win);
  const handler = windowKeyHandlers.get(win);
  if (handler) {
    win.removeEventListener("keydown", handler, true);
    windowKeyHandlers.delete(win);
  }
}

class ZoteroRhoResearchPlugin {
  data = {
    initialized: false,
    name: ADDON_NAME,
    version: ADDON_VERSION,
    homepage: ADDON_HOMEPAGE,
  };

  /** Native standalone project, branch, file, DOCX, skills, and evidence store. */
  store = {
    ...store,
    subscribe: store.subscribeWorkspace,
  };

  /** Native in-process Zotero helpers used directly by workspace.html (zero external server). */
  native = {
    getSettings,
    getEffectiveUiLang,
    setPref,
    listStyles: listCitationStyles,
    formatCSL: formatItemsWithCSL,
    formatExport,
    callAi: callAiChat,
    callAiStream,
    callAiWithTools,
    abortAi: abortActiveAiRequest,
    testAi: testAiConnection,
  };

  /** Deep native Zotero 11 integrations (PDF fulltext worker, live Reader/Library context, Rho-research collection tree sync, Better-Notes-style bidirectional sync, batch tagging). */
  zotero = {
    getLiveContext: getLiveZoteroContext,
    extractFullText: extractItemFullText,
    extractHeuristicMatrixFields,
    harvestAnnotations: harvestItemAnnotations,
    batchTagItems: batchTagProjectItems,
    toggleSidePanel: () => toggleSidePanel(),
    syncCollectionTree: (force = true) => syncAllProjectsToZoteroTree(force),
    syncProjectCollectionTree: (projectId: string, force = true) =>
      syncProjectCollectionTree(projectId, { force }),
    selectCollectionByKey: selectZoteroCollectionByKey,
    getRootCollectionInfo,
    syncNote: async (
      projectId: string,
      kind: "notes" | "manuscript",
      title: string,
      markdown: string,
    ) => {
      const ws = await store.loadWorkspace();
      const proj = ws.projects.find((p) => p.id === projectId) || (await store.getActiveProject());
      const existingKey =
        kind === "manuscript" ? proj.syncedManuscriptNoteKey : proj.syncedNoteKey;
      const res = await syncNoteToZotero(proj, title, markdown, existingKey);
      await store.setProjectSyncedNoteKey(proj.id, kind, res.key, res.updated);
      return res;
    },
  };

  /** Built-in 0-dep JS stats notebook + auto-discovered local R/Python/Console/CLI Agent workers. */
  workers = {
    checkRequirements,
    discoverRuntimes,
    autoConfigureRuntimes,
    interrupt: interruptActiveExecution,
    runJs: async (code: string, projectId: string, papers: any[]) => {
      const files = (await store.listProjectFiles(projectId)).map((f) => f.path);
      return runBuiltinJsCell(code, {
        papers,
        files,
        readText: async (rel: string) => (await store.readProjectTextFile(projectId, rel)).content,
        writeText: async (rel: string, content: string) => {
          await store.writeProjectTextFile(projectId, rel, content, { author: "user", summary: "笔记本 JS 单元格写入" });
        },
      });
    },
    runKernel: async (lang: "r" | "python", code: string, projectId: string) => {
      const ws = await store.loadWorkspace();
      const proj = ws.projects.find((p) => p.id === projectId) || (await store.getActiveProject());
      return runLocalKernelCell(lang, code, store.getEffectiveProjectRoot(proj));
    },
    runConsole: async (cmd: string, projectId: string) => {
      const ws = await store.loadWorkspace();
      const proj = ws.projects.find((p) => p.id === projectId) || (await store.getActiveProject());
      return runConsoleCommand(cmd, store.getEffectiveProjectRoot(proj));
    },
    runCliAgent: async (
      prompt: string,
      projectId: string,
      explicitPathOrOpts?: string | CliAgentTurnOptions,
    ) => {
      const ws = await store.loadWorkspace();
      const proj = ws.projects.find((p) => p.id === projectId) || (await store.getActiveProject());
      const attachedDirs = (proj.sources || []).map((s) => s.root).filter(Boolean);
      const opts: CliAgentTurnOptions =
        typeof explicitPathOrOpts === "string"
          ? { explicitPath: explicitPathOrOpts, attachedDirs }
          : { attachedDirs, ...(explicitPathOrOpts || {}) };
      return runCliAgentTurn(prompt, store.getEffectiveProjectRoot(proj), opts);
    },
    runAntigravity: async (prompt: string, projectId: string, opts?: CliAgentTurnOptions) => {
      const ws = await store.loadWorkspace();
      const proj = ws.projects.find((p) => p.id === projectId) || (await store.getActiveProject());
      const attachedDirs = (proj.sources || []).map((s) => s.root).filter(Boolean);
      return runAntigravityTurn(prompt, store.getEffectiveProjectRoot(proj), { attachedDirs, ...(opts || {}) });
    },
    runCodex: async (prompt: string, projectId: string, opts?: CliAgentTurnOptions) => {
      const ws = await store.loadWorkspace();
      const proj = ws.projects.find((p) => p.id === projectId) || (await store.getActiveProject());
      const attachedDirs = (proj.sources || []).map((s) => s.root).filter(Boolean);
      return runCodexTurn(prompt, store.getEffectiveProjectRoot(proj), { attachedDirs, ...(opts || {}) });
    },
  };

  /** Automatic local software skill discovery & search (Antigravity, Codex, .agents, Claude Code). */
  skills = {
    discoverExternal: async (opts?: { force?: boolean; projectId?: string }) => {
      let projectRoot: string | undefined;
      if (opts?.projectId) {
        const ws = await store.loadWorkspace();
        const proj = ws.projects.find((p) => p.id === opts.projectId);
        if (proj) projectRoot = store.getEffectiveProjectRoot(proj);
      }
      return discoverExternalSkills({ force: opts?.force, projectRoot });
    },
    searchExternal: async (opts?: {
      query?: string;
      sourceApp?: "antigravity" | "codex" | "agents" | "claude" | "project" | "all" | "for-antigravity" | "for-codex";
      limit?: number;
      force?: boolean;
      projectId?: string;
    }) => {
      let projectRoot: string | undefined;
      if (opts?.projectId) {
        const ws = await store.loadWorkspace();
        const proj = ws.projects.find((p) => p.id === opts.projectId);
        if (proj) projectRoot = store.getEffectiveProjectRoot(proj);
      }
      return searchExternalSkills({ ...opts, projectRoot });
    },
    readExternal: readExternalSkillContent,
    importExternalToProject: async (projectId: string, skill: ExternalSkillInfo) => {
      const content = await readExternalSkillContent(skill.filePath);
      const saved = await store.saveSkill(projectId, {
        name: skill.name,
        description: skill.description || `导入自 ${skill.sourceLabel}`,
        content,
        author: skill.sourceLabel,
        reason: `从本机软件技能库自动导入（${skill.sourceLabel}）`,
        evidence: skill.filePath,
        enabled: true,
      });
      // Also mirror into <projectRoot>/.agents/skills/<slug>/SKILL.md so both Antigravity & Codex auto-load it natively!
      try {
        const slug =
          skill.dirName.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "-") ||
          skill.name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "-") ||
          saved.id;
        await store.writeProjectTextFile(projectId, `.agents/skills/${slug}/SKILL.md`, content, {
          author: "user",
          summary: `镜像软件技能至 .agents/skills/${slug}/SKILL.md`,
        });
      } catch {
        // ignore mirror failure if folder is read-only
      }
      return saved;
    },
  };

  /** UI actions invokable from workspace.html and menus. */
  actions = {
    openWorkbench: () => openWorkbench(),
    openSettings: () => openSettingsPane(),
    onLanguageChanged: () => {
      try {
        refreshToolbarButtons();
        registerProjectColumn();
        store.notifyExternalZoteroChange();
      } catch {
        // ignore
      }
    },
    pickFolder,
    pickFile,
    saveBinaryWithFilePicker,
    copySelectionJSON: () => copyItemsFormatted(getSelectedRawItems(), "json"),
    copySelectionMarkdown: () => copyItemsFormatted(getSelectedRawItems(), "md"),
    copySelectionBibTeX: () => copyItemsFormatted(getSelectedRawItems(), "bibtex"),
    exportSelectionToFile: (format: "json" | "md" | "bibtex" = "json") =>
      exportItemsWithFilePicker(getSelectedRawItems(), format),
    exportItemsToFile: (items: any[], format: "json" | "md" | "bibtex", suggestedName?: string) =>
      exportItemsWithFilePicker(items, format, suggestedName),
  };

  /** Public programmatic API (v4, backward-compatible with v1–v3). */
  api = {
    version: 4,
    getSelectedItems: () => serializeItemsSync(getSelectedRawItems()),
    getItem: (itemID: number) => {
      const item = Zotero.Items.get(itemID);
      return item ? serializeItemsSync([item])[0] : null;
    },
    searchItems: async (query: string, limit = 100) => {
      const search = new Zotero.Search();
      search.libraryID = Zotero.Libraries.userLibraryID;
      search.addCondition("quicksearch-titleCreatorYear", "contains", String(query || ""));
      const ids: number[] = await search.search();
      return serializeItemsSync(Zotero.Items.get(ids.slice(0, Math.max(1, Math.min(limit, 500)))));
    },
    getCollections: () => getCollectionsList(),
    createNote: async (parentItemID: number, html: string, tags: string[] = []) => {
      const parent = Zotero.Items.get(parentItemID);
      if (!parent || !parent.isRegularItem()) throw new Error("A regular Zotero item is required");
      const note = new Zotero.Item("note");
      note.libraryID = parent.libraryID;
      note.parentID = parent.id;
      note.setNote(String(html || ""));
      for (const t of tags) if (String(t).trim()) note.addTag(String(t).trim());
      await note.saveTx();
      return { id: note.id, key: note.key, parentID: note.parentID, libraryID: note.libraryID };
    },
    openItem: (itemID: number) => {
      const item = Zotero.Items.get(itemID);
      if (!item) return false;
      Zotero.getActiveZoteroPane?.()?.selectItem?.(itemID);
      return true;
    },
    getSelectedItemsRich: () => serializeItems(getSelectedRawItems()),
    getItemRich: async (itemIDOrKey: number | string) => {
      const item =
        typeof itemIDOrKey === "number"
          ? Zotero.Items.get(itemIDOrKey)
          : Zotero.Items.getByLibraryAndKey(Zotero.Libraries.userLibraryID, itemIDOrKey);
      return item ? serializeItem(item) : null;
    },
    exportItems: (itemIDs: number[], format: ExportFormat = "json") => {
      const raw = itemIDs.length ? Zotero.Items.get(itemIDs) || [] : getSelectedRawItems();
      return copyItemsFormatted(raw, format);
    },
    openItemAttachment: async (itemID: number, page?: number) => {
      const item = Zotero.Items.get(itemID);
      if (!item) return false;
      const target = item.isRegularItem?.()
        ? Zotero.Items.get((item.getAttachments?.() || [])[0])
        : item;
      if (!target || !Zotero.Reader?.open) return false;
      await Zotero.Reader.open(target.id, page && page > 0 ? { page } : undefined);
      return true;
    },
    addTags: async (itemID: number, tags: string[]) => {
      const item = Zotero.Items.get(itemID);
      if (!item) throw new Error("Item not found");
      for (const t of tags) if (String(t).trim()) item.addTag(String(t).trim());
      await item.saveTx();
      return (item.getTags?.() || []).map((t: any) => String(t.tag));
    },
    getStatus: () => ({
      name: ADDON_NAME,
      version: ADDON_VERSION,
      homepage: ADDON_HOMEPAGE,
      standalone: true,
      storagePath: store.getStoreFilePath(),
      mcp: getMcpStatus(),
      bridge: describeBridge(),
    }),
  };

  hooks = {
    onStartup: async () => {
      await Promise.all([
        Zotero.initializationPromise,
        Zotero.unlockPromise,
        Zotero.uiReadyPromise,
      ]);

      initLocale();
      store.registerCollectionTreeSyncHook((projectId?: string) =>
        projectId
          ? syncProjectCollectionTree(projectId, { force: false })
          : syncAllProjectsToZoteroTree(false),
      );
      void store.loadWorkspace().then(() => syncAllProjectsToZoteroTree(false)).catch(() => {});
      // Silently auto-discover local Rscript / Python / Antigravity / Codex / CLI agents & software skills
      void autoConfigureRuntimes(false).catch(() => {});
      void discoverExternalSkills({ force: false }).catch(() => {});

      try {
        if (typeof Zotero.PreferencePanes?.register === "function") {
          prefsRegisteredID = await Zotero.PreferencePanes.register({
            pluginID: ADDON_ID,
            id: `zotero-prefpane-${ADDON_REF}`,
            src: `chrome://${ADDON_REF}/content/preferences.xhtml`,
            label: getString("prefs-title", undefined, ADDON_NAME),
            image: ICON_48,
            stylesheets: [`chrome://${ADDON_REF}/content/rhoResearch.css`],
            helpURL: ADDON_HOMEPAGE,
          });
        }
      } catch (err) {
        Zotero.debug(`Zotero-Rho-research PreferencePanes registration failed: ${err}`);
      }

      registerMenus();
      registerItemPaneSection();
      registerProjectColumn();
      registerReaderIntegrations();
      registerZoteroNotifier(() => store.notifyExternalZoteroChange());
      registerBridgeEndpoints();
      registerMcpEndpoint();

      Zotero.getMainWindows?.().forEach((win: any) => attachWindowResources(win));
      this.data.initialized = true;
      Zotero.debug(`${ADDON_NAME} v${ADDON_VERSION} (zero-dependency native) ready`);
    },
    onMainWindowLoad: async (win: Window) => {
      attachWindowResources(win);
    },
    onMainWindowUnload: async (win: Window) => {
      detachWindowResources(win);
    },
    onPrefsEvent: (type: string, data: { window: Window }) => {
      if (type === "load" && data?.window) {
        initPreferencesPane(data.window);
      }
    },
    onShutdown: async () => {
      store.registerCollectionTreeSyncHook(null);
      abortActiveAiRequest();
      await interruptActiveExecution();
      closeWorkbenchResources();
      unregisterZoteroNotifier();
      unregisterReaderIntegrations();
      unregisterMcpEndpoint();
      unregisterBridgeEndpoints();
      unregisterProjectColumn();
      unregisterItemPaneSection();
      unregisterMenus();
      if (prefsRegisteredID) {
        try {
          Zotero.PreferencePanes?.unregister?.(prefsRegisteredID);
        } catch {
          // ignore
        }
        prefsRegisteredID = null;
      }
      Zotero.getMainWindows?.().forEach((win: any) => detachWindowResources(win));
      this.data.initialized = false;
    },
  };
}

Zotero.ZoteroRhoResearch = new ZoteroRhoResearchPlugin();
