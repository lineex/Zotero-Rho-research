import { flattenBranchTree } from "../core/index";
import type { ResearchProject } from "../runtime/store";
import {
  AppState,
  classifyCategory,
  collectEvidence,
  ColorScheme,
  el,
  FileCategory,
  getPlugin,
  getZotero,
  hydratePapers,
  insertAtCursor,
  listZoteroCollectionsTree,
  projectHue,
  projectInitials,
  RouteKey,
  showInlineToast,
  StudioTab,
  ThemePreset,
} from "./context";
import { categoryLabel, getUiLang, isEn, L, relativeTimeLabel, setUiLang, syncUiLangFromHost } from "./i18n";
import { icon } from "./icons";
import { modalPrompt, openCitationPicker, openCommandPalette, openRuntimeSettingsModal, openShortcutsHelpModal } from "./modal";
import { renderSideDrawer, selectAgentEngineWithSkill } from "./views/drawers";
import { renderGraphView } from "./views/graphView";
import { renderHomeView, triggerCreateProject, triggerOpenFolderProject } from "./views/homeView";
import { renderOverviewView } from "./views/overviewView";
import { renderResearchView } from "./views/researchView";
import { renderReviewView } from "./views/reviewView";
import { exportEvidenceBundleZip, renderSkillsView } from "./views/skillsView";
import { renderStudioView, stopManuscriptPoller } from "./views/studioView";
import { renderZoteroLibraryView } from "./views/zoteroLibraryView";

const THEME_KEY = "zotero-rho-theme-v1";
const SCHEME_KEY = "zotero-rho-scheme-v1";
const DRAWER_W_KEY = "zotero-rho-drawer-w-v1";

const THEME_PRESETS: Array<{ id: ThemePreset; zh: string; en: string; dot: string }> = [
  { id: "ink", zh: "墨靛", en: "Ink", dot: "#5046c8" },
  { id: "sage", zh: "鼠尾草绿", en: "Sage", dot: "#1e6b52" },
  { id: "warm-paper", zh: "暖纸", en: "Warm Paper", dot: "#9c4f24" },
  { id: "graphite", zh: "石墨灰", en: "Graphite", dot: "#2558b8" },
  { id: "obsidian", zh: "黑曜石", en: "Obsidian", dot: "#4f46e5" },
];

const expandedGroups = new Set<string>(["files"]);

function readStoredTheme(): { theme: ThemePreset; scheme: ColorScheme } {
  let theme: ThemePreset = "ink";
  let scheme: ColorScheme = "light";
  try {
    const t = localStorage.getItem(THEME_KEY) as ThemePreset | null;
    if (t && THEME_PRESETS.some((p) => p.id === t)) theme = t;
    const s = localStorage.getItem(SCHEME_KEY) as ColorScheme | null;
    if (s === "system" || s === "light" || s === "dark") scheme = s;
  } catch {}
  return { theme, scheme };
}

function applyTheme(theme: ThemePreset, scheme: ColorScheme): void {
  const effective = scheme === "system"
    ? (window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light")
    : scheme;
  document.documentElement.dataset.rhoTheme = theme;
  document.documentElement.dataset.rhoScheme = effective;
  try {
    localStorage.setItem(THEME_KEY, theme);
    localStorage.setItem(SCHEME_KEY, scheme);
  } catch {}
}

function localizedBuiltinTabTitle(tab: StudioTab): string {
  if (tab.path) return tab.title;
  switch (tab.kind) {
    case "files": return L("文件", "Files");
    case "library": return L("Zotero 文库", "Zotero Library");
    case "notebook": return L("笔记本与终端", "Notebook & Shell");
    case "manuscript": return L("终稿写作", "Manuscript");
    case "docx": return L("DOCX 修订审阅", "DOCX Review");
    case "table": return L("数据表格与 Diff", "Table & Diff");
    case "chart": return L("交互图表", "Charts");
    case "matrix": return L("对比矩阵", "Matrix");
    case "media": return L("图片批注", "Media");
    default: return tab.title;
  }
}

function syncStudioTabTitles(): void {
  for (const t of [...state.leftTabs, ...state.rightTabs]) {
    t.title = localizedBuiltinTabTitle(t);
  }
}

function applyWorkspaceLocale(): void {
  const lang = getUiLang();
  document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  document.title = L("Zotero-Rho-research 工作台", "Zotero-Rho-research Workbench");

  const setText = (id: string, text: string) => {
    const node = document.getElementById(id);
    if (node) node.textContent = text;
  };
  const setTitle = (id: string, title: string) => {
    const node = document.getElementById(id);
    if (node) node.title = title;
  };

  setText("settings-tools-label", L("设置与工具", "Settings & Tools"));
  setText("tools-count", lang === "en" ? "EN" : "中文");
  setText("topbar-home-label", L("项目", "Projects"));
  setText("btn-topbar-views", L("+ 视图", "+ Views"));
  setText("btn-topbar-import", L("导入文献", "Import"));
  setText("btn-toggle-notes", L("笔记", "Notes"));
  setText("btn-toggle-agent", L("智能体", "Agent"));
  setText("error-banner-retry", L("重试", "Retry"));

  setTitle("btn-brand-home", L("返回所有项目", "All Projects"));
  setTitle("btn-cmd-palette", L("搜索与命令面板 (Ctrl+K)", "Search & Command Palette (Ctrl+K)"));
  setTitle("btn-sidebar-refresh", L("刷新项目数据", "Refresh Project Data"));
  setTitle("btn-toggle-nav", L("收起/展开侧栏", "Toggle Sidebar"));
  setTitle("btn-live-zotero-ctx", L("Zotero 实时联动（当前选中条目 / 正在阅读的 PDF）", "Live Zotero Sync (selected items / open PDF)"));
  setTitle("btn-topbar-import", L("将 Zotero 当前选中的常规文献加入项目", "Add selected Zotero items to this project"));
  setTitle("btn-toggle-notes", L("切换项目笔记面板", "Toggle Project Notes"));
  setTitle("btn-toggle-agent", L("切换智能体 / 递归分支面板 (Ctrl+/)", "Toggle Agent / Branch Drawer (Ctrl+/)"));
  setTitle("btn-topbar-help", L("快捷键与全功能操作指南 (?)", "Shortcuts & Guide (?)"));

  const tabLabels: Record<string, [string, string]> = {
    overview: ["概览", "Overview"],
    studio: ["工作台", "Studio"],
    library: ["Zotero 文库", "Library"],
    graph: ["图谱", "Graph"],
    research: ["研究", "Research"],
    skills: ["技能", "Skills"],
    review: ["审阅", "Review"],
  };
  document.querySelectorAll<HTMLElement>(".place-tab").forEach((btn) => {
    const r = btn.dataset.route || "";
    const pair = tabLabels[r];
    const spans = btn.querySelectorAll("span");
    if (pair && spans[1]) spans[1].textContent = L(pair[0], pair[1]);
  });

  const connLbl = document.getElementById("conn-label");
  const plugin = getPlugin();
  if (connLbl && plugin?.store) {
    connLbl.textContent = plugin.native?.getSettings?.()?.aiEnabled
      ? L("原生就绪 · AI 已开启", "Ready · AI Enabled")
      : L("已就绪 · 零依赖", "Ready · Standalone");
  }
  syncStudioTabTitles();
}

const initPref = readStoredTheme();
applyTheme(initPref.theme, initPref.scheme);
let initDrawerW = 396;
try {
  const savedW = Number(localStorage.getItem(DRAWER_W_KEY));
  if (Number.isFinite(savedW) && savedW >= 280 && savedW <= 680) initDrawerW = savedW;
} catch {}

const state: AppState = {
  ws: null,
  files: [],
  papers: [],
  evidence: [],
  route: "overview",
  researchTab: "overview",
  reviewTab: "docx",
  graphMode: "findings",
  filesFilter: "all",
  activeCollectionKey: "__all__",
  selectedLibraryItemKey: null,
  lastActiveEditor: null,
  drawer: null,
  drawerWidth: initDrawerW,
  notesMode: "read",
  navCollapsed: false,
  activeBranchId: null,
  showTrashedBranches: false,
  activeDocxPath: null,
  activeMediaPath: null,
  activeTablePath: null,
  diffTablePath: null,
  activeSkillId: null,
  answerIndex: 0,
  selectedDataRows: [],
  analysisContext: [],
  pinAnalysisContext: (item, opts) => {
    const id = `ctx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    // Deduplicate identical (kind + title + filePath) so re-clicking updates cleanly
    const existingIdx = state.analysisContext.findIndex(
      (x) => x.kind === item.kind && x.title === item.title && (x.filePath || "") === (item.filePath || ""),
    );
    if (existingIdx >= 0) state.analysisContext.splice(existingIdx, 1);
    state.analysisContext.unshift({ id, ...item });
    if (state.analysisContext.length > 10) state.analysisContext.length = 10;
    if (opts?.prefillPrompt) {
      window.dispatchEvent(new CustomEvent("rho:prefill-agent-prompt", { detail: { prompt: opts.prefillPrompt } }));
    }
    if (opts?.openAgent) {
      state.drawer = "agent";
      renderApp();
    } else {
      state.toast(L(`已加入 AI 分析上下文：${item.title}`, `Pinned to AI context: ${item.title}`));
    }
  },
  leftTabs: [{ id: "files", kind: "files", title: L("文件", "Files") }],
  rightTabs: [],
  activeLeftTab: "files",
  activeRightTab: "",
  splitOpen: false,
  studioTimelineOpen: false,
  theme: initPref.theme,
  scheme: initPref.scheme,
  registerEditor: (editor, label, projId) => {
    editor.addEventListener("focus", () => {
      state.lastActiveEditor = { el: editor, label, projId };
    });
  },
  insertIntoTargetEditor: async (text, proj, labelHint) => {
    const tgt = state.lastActiveEditor;
    if (tgt && tgt.projId === proj.id && tgt.el.isConnected && !tgt.el.hidden) {
      insertAtCursor(tgt.el, text);
      state.toast(L(`已插入至「${tgt.label}」光标处。`, `Inserted into "${tgt.label}".`));
      return;
    }
    const plugin = getPlugin();
    await plugin?.store?.updateManuscript?.(proj.id, { content: `${proj.manuscript.content.trimEnd()}\n\n${text}\n` });
    state.toast(L(`已写入「${labelHint || "终稿写作"}」（打开工作台即可继续编辑）。`, `Appended to "${labelHint || "Manuscript"}".`));
    await reloadData({ soft: true });
  },
  reload: async (opts) => reloadData(opts),
  render: () => renderApp(),
  setRoute: (route: RouteKey) => {
    state.route = route;
    if (route !== "studio") stopManuscriptPoller();
    renderApp();
  },
  openTab: (tab: StudioTab, pane: "left" | "right" = "left") => {
    const arr = pane === "left" ? state.leftTabs : state.rightTabs;
    if (!arr.some((t) => t.id === tab.id)) arr.push(tab);
    if (pane === "left") state.activeLeftTab = tab.id;
    else { state.splitOpen = true; state.activeRightTab = tab.id; }
  },
  openFileInStudio: (relPath: string, pane: "left" | "right" = "left") => {
    const name = relPath.split("/").pop() || relPath;
    const lower = relPath.toLowerCase();
    if (lower.endsWith(".docx")) {
      state.activeDocxPath = relPath;
      state.openTab({ id: `docx:${relPath}`, kind: "docx", title: name, path: relPath }, pane);
    } else if (lower.endsWith(".csv") || lower.endsWith(".tsv")) {
      state.activeTablePath = relPath;
      state.openTab({ id: `table:${relPath}`, kind: "table", title: name, path: relPath }, pane);
    } else if (lower.endsWith(".html") || lower.endsWith(".htm")) {
      state.openTab({ id: `html:${relPath}`, kind: "html", title: name, path: relPath }, pane);
    } else if (lower.endsWith(".pdf")) {
      state.openTab({ id: `pdf:${relPath}`, kind: "pdf", title: name, path: relPath }, pane);
    } else if (/\.(png|jpg|jpeg|svg|webp)$/i.test(lower)) {
      state.activeMediaPath = relPath;
      state.openTab({ id: `media:${relPath}`, kind: "media", title: name, path: relPath }, pane);
    } else {
      state.openTab({ id: `file:${relPath}`, kind: "file", title: name, path: relPath }, pane);
    }
  },
  openCiteModal: (editor, proj) => openCitationPicker(editor, proj, state),
  toast: (msg) => showInlineToast(msg),
  showError: (msg) => {
    const banner = document.getElementById("error-banner");
    const txt = document.getElementById("error-banner-text");
    if (banner && txt) {
      txt.textContent = msg;
      banner.hidden = false;
    }
    showInlineToast(msg);
  },
  clearError: () => {
    const banner = document.getElementById("error-banner");
    if (banner) banner.hidden = true;
  },
};

function getActiveProj(): ResearchProject | null {
  if (!state.ws?.projects?.length) return null;
  return state.ws.projects.find((p) => p.id === state.ws!.activeProjectId) || state.ws.projects[0] || null;
}

function hydrateStaticIcons(): void {
  const put = (id: string, name: Parameters<typeof icon>[0], size = 15) => {
    const node = document.getElementById(id);
    if (node) { node.textContent = ""; node.appendChild(icon(name, size)); }
  };
  put("cmd-search-ico", "search", 13);
  put("ico-tools", "tool", 15);
  put("ico-tools-caret", "chevron", 12);
  put("btn-sidebar-refresh", "refresh", 14);
  put("btn-toggle-nav", "sidebar", 16);

  const tabIcons: Record<string, Parameters<typeof icon>[0]> = {
    overview: "overview",
    studio: "layout",
    library: "book",
    graph: "graph",
    research: "research",
    skills: "skills",
    review: "question",
  };
  document.querySelectorAll<HTMLElement>(".place-tab").forEach((btn) => {
    const r = btn.dataset.route || "";
    const slot = btn.querySelector(".pt-ico");
    if (slot && tabIcons[r]) { slot.textContent = ""; slot.appendChild(icon(tabIcons[r], 15)); }
  });
}

function renderSidebar(proj: ResearchProject | null): void {
  const nav = document.getElementById("project-nav")!;
  nav.classList.toggle("collapsed", state.navCollapsed);
  const switcherSlot = document.getElementById("side-switcher-slot")!;
  const scroll = document.getElementById("side-scroll")!;
  switcherSlot.textContent = "";
  scroll.textContent = "";

  const plugin = getPlugin();
  const isHome = state.route === "home" || !proj;

  if (isHome) {
    const sec = el("div", { class: "nav-section" });
    const head = el("div", { class: "nav-heading" });
    head.appendChild(el("span", { class: "section-label" }, L("项目", "Projects")));
    const addBtn = el("button", { type: "button", class: "icon-button nav-add", title: L("新建项目", "New Project") });
    addBtn.appendChild(icon("plus", 14));
    addBtn.addEventListener("click", () => void triggerCreateProject(state));
    head.appendChild(addBtn);
    sec.appendChild(head);

    const grp = el("div", { class: "nav-group" });
    for (const p of state.ws?.projects || []) {
      const row = el("button", { type: "button", class: `nav-row${p.id === proj?.id ? " active" : ""}` });
      const av = el("span", { class: `project-avatar ${projectHue(p.id + p.name)}` }, projectInitials(p.name));
      row.append(av, el("span", { class: "nav-row-name" }, p.name));
      row.addEventListener("click", async () => {
        await plugin?.store?.setActiveProject?.(p.id);
        state.setRoute("overview");
        await reloadData();
      });
      grp.appendChild(row);
    }
    sec.appendChild(grp);
    scroll.appendChild(sec);
    return;
  }

  // Project Switcher dropdown button
  const swBtn = el("button", { type: "button", class: "proj-switcher", title: L("切换项目", "Switch Project") });
  swBtn.append(
    el("span", { class: `project-avatar ${projectHue(proj.id + proj.name)}` }, projectInitials(proj.name)),
    el("span", { class: "proj-switcher-name" }, proj.name),
    icon("updown", 13),
  );
  swBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    openProjectSwitcher(swBtn);
  });
  switcherSlot.appendChild(swBtn);

  // 1. 对话 / Branches (Recursive 32-level branch tree + Zotero subcollection jump)
  const convSec = el("div", { class: "nav-section" });
  const cHead = el("div", { class: "nav-heading" });
  cHead.appendChild(el("span", { class: "section-label" }, L("对话与分支", "Branches")));
  const cAdd = el("button", { type: "button", class: "icon-button nav-add", title: L("新建主支（同步至 Rho-research 子分类）", "New Main Branch (mirrors to Rho-research)") });
  cAdd.appendChild(icon("plus", 14));
  cAdd.addEventListener("click", async () => {
    const title = await modalPrompt(
      L("新建主研究分支", "New Main Branch"),
      L("分支标题", "Branch Title"),
      "",
      L("例如：主结果独立复核", "e.g., Independent Primary Outcome Audit"),
    );
    if (!title) return;
    const br = await plugin?.store?.addBranch?.(proj.id, title, null);
    if (br) state.activeBranchId = br.id;
    state.drawer = "agent";
    await reloadData();
  });
  cHead.appendChild(cAdd);
  convSec.appendChild(cHead);

  const flat = flattenBranchTree(proj.branches, { includeTrashed: false });
  if (!flat.length) {
    convSec.appendChild(el("p", { class: "nav-empty-note" }, L("暂无对话分支", "No branches yet")));
  } else {
    for (const { branch, depth } of flat.slice(0, 20)) {
      const line = el("div", { class: "nav-branch-line" });
      const btn = el("button", {
        type: "button",
        class: `nav-branch-row${state.drawer === "agent" && state.activeBranchId === branch.id ? " active" : ""}`,
        style: `padding-left:${6 + Math.min(depth * 11, 55)}px;`,
        title: L(
          `${branch.title}\n${branch.messages.length} 条消息${branch.zoteroCollectionKey ? "\n已映射至 Zotero Rho-research 子分类" : ""}`,
          `${branch.title}\n${branch.messages.length} message(s)${branch.zoteroCollectionKey ? "\nMirrored in Zotero Rho-research tree" : ""}`,
        ),
      });
      const pending = (branch.handoffs || []).filter((h) => h.decision === "pending").length;
      btn.append(
        el("span", { class: `nav-branch-tag${branch.parentId ? " sub" : ""}` }, branch.parentId ? L("分支", "Sub") : L("主支", "Main")),
        el("span", { class: "nav-branch-title" }, branch.title),
      );
      if (pending > 0) btn.appendChild(el("span", { class: "nav-branch-tag warn" }, String(pending)));
      else btn.appendChild(el("span", { class: "nav-when" }, relativeTimeLabel(branch.updatedAt)));
      btn.addEventListener("click", () => {
        state.activeBranchId = branch.id;
        state.drawer = "agent";
        renderApp();
      });
      line.appendChild(btn);

      if (branch.zoteroCollectionKey) {
        const zJump = el("button", {
          type: "button",
          class: "nav-branch-zbtn",
          title: L("在 Zotero 文库中查看此分支对应子分类", "Open this branch's Zotero subcollection"),
        });
        zJump.appendChild(icon("folder", 12));
        zJump.addEventListener("click", (ev) => {
          ev.stopPropagation();
          state.activeCollectionKey = branch.zoteroCollectionKey!;
          state.selectedLibraryItemKey = null;
          state.setRoute("library");
        });
        line.appendChild(zJump);
      }
      convSec.appendChild(line);
    }
  }
  scroll.appendChild(convSec);

  // 2. 工作区 / Workspace
  const wsSec = el("div", { class: "nav-section" });
  const wHead = el("div", { class: "nav-heading" });
  wHead.appendChild(el("span", { class: "section-label" }, L("工作区", "Workspace")));
  wsSec.appendChild(wHead);
  const wsBtn = el("button", { type: "button", class: `nav-row${state.route === "studio" ? " active" : ""}` });
  wsBtn.append(icon("layout", 15), el("span", { class: "nav-row-name" }, L("工作区", "Studio")), el("span", { class: "nav-row-count" }, String(state.leftTabs.length + (state.splitOpen ? state.rightTabs.length : 0))));
  wsBtn.addEventListener("click", () => state.setRoute("studio"));
  wsSec.appendChild(wsBtn);
  scroll.appendChild(wsSec);

  // 3. 来源 / Sources (Files + Variables + Zotero Collections)
  const srcSec = el("div", { class: "nav-section" });
  const sHead = el("div", { class: "nav-heading" });
  sHead.appendChild(el("span", { class: "section-label" }, L("来源", "Sources")));
  const sAdd = el("button", { type: "button", class: "icon-button nav-add", title: L("附加本地源文件夹 (@alias)", "Attach Local Source Folder (@alias)") });
  sAdd.appendChild(icon("plus", 14));
  sAdd.addEventListener("click", async () => {
    const dir = await plugin?.actions?.pickFolder?.(L("选择要附加的本地源文件夹", "Select Local Source Folder"));
    if (!dir) return;
    const alias = await modalPrompt(L("附加源目录别名", "Source Folder Alias"), L("别名（用于 @alias 引用）", "Alias (for @alias paths)"), "data");
    if (!alias) return;
    await plugin?.store?.attachSourceFolder?.(proj.id, alias, dir);
    state.toast(L(`已附加源目录 @${alias}`, `Attached source folder @${alias}`));
    await reloadData();
  });
  sHead.appendChild(sAdd);
  srcSec.appendChild(sHead);

  // 文件 / Files
  const fWrap = el("div", { class: "nav-folding" });
  const fBtn = el("button", { type: "button", class: "nav-row" });
  fBtn.append(icon("folder", 15), el("span", { class: "nav-row-name" }, L("文件", "Files")), el("span", { class: "nav-row-count" }, String(state.files.length)));
  fBtn.addEventListener("click", () => {
    state.filesFilter = "all";
    state.openTab({ id: "files", kind: "files", title: L("文件", "Files") });
    state.setRoute("studio");
  });
  const fOpen = expandedGroups.has("files");
  const fFold = el("button", { type: "button", class: "icon-button nav-fold", "aria-expanded": String(fOpen), title: fOpen ? L("收起文件分类", "Collapse Files") : L("展开文件分类", "Expand Files") });
  const fTw = el("span", { class: "nav-twisty" });
  fTw.appendChild(icon("chevron", 11, 2));
  fFold.appendChild(fTw);
  fFold.addEventListener("click", () => {
    if (expandedGroups.has("files")) expandedGroups.delete("files");
    else expandedGroups.add("files");
    renderSidebar(proj);
  });
  fWrap.append(fBtn, fFold);
  srcSec.appendChild(fWrap);

  if (fOpen) {
    const subGrp = el("div", { class: "nav-subgroups" });
    const cats: Array<{ id: FileCategory; ico: Parameters<typeof icon>[0] }> = [
      { id: "data", ico: "table" },
      { id: "code", ico: "code" },
      { id: "results", ico: "chart" },
      { id: "manuscript", ico: "document" },
      { id: "notes", ico: "document" },
      { id: "references", ico: "book" },
    ];
    for (const c of cats) {
      const matched = state.files.filter((f) => classifyCategory(f, proj.manuscript.trackedPath) === c.id);
      const cnt = c.id === "references" ? state.papers.length + matched.length : matched.length;
      const r = el("button", { type: "button", class: "nav-row nav-subrow" });
      r.append(icon(c.ico, 14), el("span", { class: "nav-row-name" }, categoryLabel(c.id)), el("span", { class: "nav-row-count" }, String(cnt)));
      r.addEventListener("click", () => {
        if (c.id === "references") {
          state.researchTab = "papers";
          state.setRoute("research");
        } else {
          state.filesFilter = c.id;
          state.openTab({ id: "files", kind: "files", title: L("文件", "Files") });
          state.setRoute("studio");
        }
      });
      subGrp.appendChild(r);
    }
    srcSec.appendChild(subGrp);
  }

  // 变量 / Variables
  const latestVars = proj.runs[0]?.variables || {};
  const varEntries = Object.entries(latestVars);
  const vOpen = expandedGroups.has("vars");
  const vWrap = el("div", { class: "nav-folding" });
  const vBtn = el("button", { type: "button", class: "nav-row" });
  vBtn.append(icon("list", 15), el("span", { class: "nav-row-name" }, L("变量", "Variables")), el("span", { class: "nav-row-count" }, String(varEntries.length)));
  vBtn.addEventListener("click", () => {
    state.openTab({ id: "notebook", kind: "notebook", title: L("笔记本与终端", "Notebook & Shell") });
    state.setRoute("studio");
  });
  const vFold = el("button", { type: "button", class: "icon-button nav-fold", "aria-expanded": String(vOpen) });
  const vTw = el("span", { class: "nav-twisty" });
  vTw.appendChild(icon("chevron", 11, 2));
  vFold.appendChild(vTw);
  vFold.addEventListener("click", () => {
    if (expandedGroups.has("vars")) expandedGroups.delete("vars");
    else expandedGroups.add("vars");
    renderSidebar(proj);
  });
  vWrap.append(vBtn, vFold);
  srcSec.appendChild(vWrap);

  if (vOpen) {
    const vl = el("ul", { class: "nav-files-list" });
    if (!varEntries.length) {
      vl.appendChild(el("li", { class: "nav-empty-note" }, L("运行笔记本单元格后显示变量", "Run a notebook cell to inspect variables")));
    } else {
      for (const [k, v] of varEntries.slice(0, 16)) {
        const li = el("li");
        const b = el("button", { type: "button", class: "nav-file-btn", title: `${k} = ${v}` });
        b.append(el("span", { class: "mono" }, k), el("span", { class: "nav-var-type" }, String(v).slice(0, 12)));
        vl.appendChild(li);
        li.appendChild(b);
      }
    }
    srcSec.appendChild(vl);
  }

  // Zotero 分类 / Zotero Collections (highlights Rho-research tree!)
  const zCols = listZoteroCollectionsTree();
  const cOpen = expandedGroups.has("zcols");
  const zWrap = el("div", { class: "nav-folding" });
  const zBtn = el("button", { type: "button", class: `nav-row${state.route === "library" ? " active" : ""}` });
  zBtn.append(icon("book", 15), el("span", { class: "nav-row-name" }, L("Zotero 分类", "Collections")), el("span", { class: "nav-row-count" }, String(zCols.length)));
  zBtn.addEventListener("click", () => { state.activeCollectionKey = "__all__"; state.setRoute("library"); });
  const zFold = el("button", { type: "button", class: "icon-button nav-fold", "aria-expanded": String(cOpen), title: cOpen ? L("收起 Zotero 分类", "Collapse Collections") : L("展开 Zotero 分类", "Expand Collections") });
  const zTw = el("span", { class: "nav-twisty" });
  zTw.appendChild(icon("chevron", 11, 2));
  zFold.appendChild(zTw);
  zFold.addEventListener("click", () => {
    if (expandedGroups.has("zcols")) expandedGroups.delete("zcols");
    else expandedGroups.add("zcols");
    renderSidebar(proj);
  });
  zWrap.append(zBtn, zFold);
  srcSec.appendChild(zWrap);

  if (cOpen) {
    const zl = el("ul", { class: "nav-files-list" });
    if (!zCols.length) {
      zl.appendChild(el("li", { class: "nav-empty-note" }, L("暂无 Zotero 分类", "No Zotero collections")));
    } else {
      for (const c of zCols.slice(0, 28)) {
        const li = el("li");
        const b = el("button", {
          type: "button",
          class: `nav-file-btn${state.route === "library" && state.activeCollectionKey === c.key ? " active" : ""}`,
          style: `padding-left:${6 + Math.min(c.depth * 10, 40)}px;`,
          title: c.path,
        });
        b.append(el("span", {}, c.name), el("span", { class: "nav-var-type" }, String(c.itemCount)));
        b.addEventListener("click", () => {
          state.activeCollectionKey = c.key;
          state.selectedLibraryItemKey = null;
          state.setRoute("library");
        });
        li.appendChild(b);
        zl.appendChild(li);
      }
    }
    srcSec.appendChild(zl);
  }

  scroll.appendChild(srcSec);
}

function openProjectSwitcher(anchor: HTMLElement): void {
  const plugin = getPlugin();
  const root = document.getElementById("popover-root")!;
  root.textContent = "";
  const backdrop = el("div", { class: "pop-backdrop" });
  const pop = el("div", { class: "nav-tools-pop", style: "width:248px;" });
  const rect = anchor.getBoundingClientRect();
  pop.style.top = `${rect.bottom + 4}px`;
  pop.style.left = `${rect.left}px`;

  pop.appendChild(el("div", { class: "pop-label" }, L("切换项目", "Switch Project")));
  for (const p of state.ws?.projects || []) {
    const b = el("button", { type: "button", class: "pop-item" });
    b.append(el("span", { class: `project-avatar ${projectHue(p.id + p.name)}`, style: "width:20px;height:20px;font-size:9.5px;" }, projectInitials(p.name)), el("span", { style: "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" }, p.name));
    b.addEventListener("click", async () => {
      root.textContent = "";
      await plugin?.store?.setActiveProject?.(p.id);
      state.activeBranchId = null;
      state.activeDocxPath = null;
      state.activeMediaPath = null;
      state.activeTablePath = null;
      state.setRoute("overview");
      await reloadData();
    });
    pop.appendChild(b);
  }
  pop.appendChild(el("div", { class: "pop-sep" }));
  const bNew = el("button", { type: "button", class: "pop-item" });
  bNew.append(icon("plus", 14), el("span", {}, L("新建项目…", "New Project…")));
  bNew.addEventListener("click", () => { root.textContent = ""; void triggerCreateProject(state); });

  const bDir = el("button", { type: "button", class: "pop-item" });
  bDir.append(icon("folder", 14), el("span", {}, L("打开本地文件夹…", "Open Local Folder…")));
  bDir.addEventListener("click", () => { root.textContent = ""; void triggerOpenFolderProject(state); });

  const bAll = el("button", { type: "button", class: "pop-item" });
  bAll.append(icon("home", 14), el("span", {}, L("返回所有项目", "All Projects")));
  bAll.addEventListener("click", () => { root.textContent = ""; state.setRoute("home"); });

  pop.append(bNew, bDir, bAll);
  backdrop.addEventListener("click", () => { root.textContent = ""; });
  root.append(backdrop, pop);
}

/**
 * Categorized & simplified Settings & Tools popover (v3.2.0):
 * 1) Project & Zotero Tree  2) Runtime & Zotero  3) Language (中文/English) & Appearance
 */
function openSettingsPopover(anchor: HTMLElement): void {
  const plugin = getPlugin();
  const proj = getActiveProj();
  const root = document.getElementById("popover-root")!;
  root.textContent = "";
  anchor.setAttribute("aria-expanded", "true");

  const backdrop = el("div", { class: "pop-backdrop" });
  const pop = el("div", { class: "nav-tools-pop", style: "width:274px;" });
  const rect = anchor.getBoundingClientRect();
  pop.style.left = `${rect.left}px`;
  pop.style.bottom = `${window.innerHeight - rect.top + 6}px`;

  const close = () => { root.textContent = ""; anchor.setAttribute("aria-expanded", "false"); };
  const addItem = (ico: Parameters<typeof icon>[0], label: string, fn: () => void | Promise<void>) => {
    const b = el("button", { type: "button", class: "pop-item" });
    b.append(icon(ico, 14.5), el("span", {}, label));
    b.addEventListener("click", () => { close(); void fn(); });
    pop.appendChild(b);
  };

  // Group 1: Project & Zotero Collection Tree
  if (proj) {
    const rootName = plugin?.zotero?.getRootCollectionInfo?.()?.name || "Rho-research";
    pop.appendChild(el("div", { class: "pop-label" }, L("项目与目录", "Project & Directory")));
    addItem("book", L(`同步 ${rootName} 目录树`, `Sync ${rootName} Tree`), async () => {
      const res = await plugin?.zotero?.syncCollectionTree?.(true);
      if (res && !res.skipped) {
        state.toast(
          L(
            `已同步「${res.rootName}」：${res.projectCount} 个项目、${res.branchCount} 条分支（新建 ${res.createdCount} 个分类）。`,
            `Synced "${res.rootName}": ${res.projectCount} project(s), ${res.branchCount} branch(es) (${res.createdCount} created).`,
          ),
        );
        await reloadData({ soft: true });
      } else {
        state.toast(L("未连接到 Zotero 分类数据库。", "Zotero collections API unavailable."));
      }
    });
    addItem("folder", L("绑定项目本地目录…", "Link Local Folder…"), async () => {
      const dir = await plugin?.actions?.pickFolder?.(L("选择项目本地目录", "Select Project Folder"));
      if (!dir) return;
      await plugin?.store?.updateProjectMeta?.(proj.id, { folderPath: dir });
      state.toast(L(`已绑定目录：${dir}`, `Linked folder: ${dir}`));
      await reloadData();
    });
    addItem("download", L("导出证据包 (.zip)", "Export Evidence (.zip)"), () => void exportEvidenceBundleZip(proj, state));
    pop.appendChild(el("div", { class: "pop-sep" }));
  }

  // Group 2: Runtime & Zotero Integration
  pop.appendChild(el("div", { class: "pop-label" }, L("环境与集成", "Runtime & Zotero")));
  addItem("check", L("运行环境与自动寻路", "Runtimes & Auto-Detect"), () => openRuntimeSettingsModal(state));
  addItem("sidebar", L("随行研究侧栏 (Alt+Shift+S)", "Copilot Sidebar (Alt+Shift+S)"), () => {
    plugin?.zotero?.toggleSidePanel?.();
    state.toast(L("已切换 Zotero 主窗口随行研究侧栏。", "Toggled Zotero Copilot Sidebar."));
  });
  addItem("tool", L("插件首选项", "Plugin Preferences"), () => plugin?.actions?.openSettings?.());
  pop.appendChild(el("div", { class: "pop-sep" }));

  // Group 3: Language & Appearance
  pop.appendChild(el("div", { class: "pop-label" }, L("界面语言 / Language", "Language / 界面语言")));
  const langRow = el("div", { class: "lang-switch-row" });
  const curLang = getUiLang();
  for (const [id, lbl] of [["zh", "简体中文"], ["en", "English"]] as const) {
    const b = el("button", {
      type: "button",
      class: `swatch-btn${curLang === id ? " active" : ""}`,
      "data-lang-switch": id,
      style: "justify-content:center;",
    }, lbl);
    b.addEventListener("click", () => {
      setUiLang(id);
      applyWorkspaceLocale();
      renderApp();
      openSettingsPopover(anchor);
      state.toast(id === "en" ? "Switched interface to English." : "已切换为简体中文。");
    });
    langRow.appendChild(b);
  }
  pop.appendChild(langRow);

  pop.appendChild(el("div", { class: "pop-label" }, L("颜色模式", "Color Mode")));
  const scRow = el("div", { class: "theme-scheme-row" });
  for (const [id, zh, en] of [["system", "系统", "System"], ["light", "浅色", "Light"], ["dark", "深色", "Dark"]] as const) {
    const b = el("button", { type: "button", class: `swatch-btn${state.scheme === id ? " active" : ""}`, style: "justify-content:center;" }, L(zh, en));
    b.addEventListener("click", () => { state.scheme = id; applyTheme(state.theme, state.scheme); openSettingsPopover(anchor); });
    scRow.appendChild(b);
  }
  pop.appendChild(scRow);

  pop.appendChild(el("div", { class: "pop-label" }, L("主题配色", "Theme")));
  const thGrid = el("div", { class: "theme-preset-grid" });
  for (const p of THEME_PRESETS) {
    const b = el("button", { type: "button", class: `swatch-btn${state.theme === p.id ? " active" : ""}` });
    b.append(el("span", { class: "swatch-dot", style: `background:${p.dot};` }), document.createTextNode(L(p.zh, p.en)));
    b.addEventListener("click", () => { state.theme = p.id; applyTheme(state.theme, state.scheme); openSettingsPopover(anchor); });
    thGrid.appendChild(b);
  }
  pop.appendChild(thGrid);

  backdrop.addEventListener("click", close);
  root.append(backdrop, pop);
}

function openLiveZoteroPopover(anchor: HTMLElement, proj: ResearchProject): void {
  const plugin = getPlugin();
  const root = document.getElementById("popover-root")!;
  root.textContent = "";
  const backdrop = el("div", { class: "pop-backdrop" });
  const pop = el("div", { class: "nav-tools-pop", style: "width:296px;" });
  const rect = anchor.getBoundingClientRect();
  pop.style.top = `${rect.bottom + 6}px`;
  pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 310, rect.right - 296))}px`;

  const close = () => { root.textContent = ""; };
  const live = plugin?.zotero?.getLiveContext?.() || {
    selectedCount: 0,
    selectedKeys: [],
    selectedTitles: [],
    readerItemKey: null,
    readerTitle: null,
    collectionName: null,
  };

  pop.appendChild(el("div", { class: "pop-label" }, L("Zotero 实时焦点联动", "Live Zotero Context")));
  const summaryBox = el("div", { style: "padding:6px 9px;font-size:12px;line-height:1.45;color:var(--color-ink);background:var(--color-well);border-radius:7px;margin:2px 4px 4px;" });
  if (live.readerTitle) {
    summaryBox.textContent = L(`正在阅读 PDF：${live.readerTitle}`, `Reading PDF: ${live.readerTitle}`);
  } else if (live.selectedCount > 0) {
    summaryBox.textContent = L(
      `Zotero 已选中 ${live.selectedCount} 篇：${live.selectedTitles.slice(0, 2).join("；")}${live.selectedCount > 2 ? "…" : ""}`,
      `${live.selectedCount} selected: ${live.selectedTitles.slice(0, 2).join("; ")}${live.selectedCount > 2 ? "…" : ""}`,
    );
  } else {
    summaryBox.textContent = L(
      "提示：在 Zotero 主界面选中任意文献或打开 PDF 阅读器，即可在此一键加入项目、收录批注或提取全文。",
      "Select items or open a PDF in Zotero to add them, harvest annotations, or extract full text here.",
    );
  }
  pop.appendChild(summaryBox);

  const targetKeys: string[] = live.readerItemKey
    ? [live.readerItemKey]
    : Array.isArray(live.selectedKeys)
      ? live.selectedKeys
      : [];

  const addAct = (ico: Parameters<typeof icon>[0], label: string, disabled: boolean, fn: () => void | Promise<void>) => {
    const b = el("button", { type: "button", class: "pop-item", disabled });
    b.append(icon(ico, 14.5), el("span", {}, label));
    b.addEventListener("click", () => { close(); void fn(); });
    pop.appendChild(b);
  };

  addAct(
    "plus",
    targetKeys.length
      ? L(`加入当前项目（${targetKeys.length} 篇）`, `Add to Project (${targetKeys.length})`)
      : L("加入当前项目（请先在 Zotero 选中条目）", "Add to Project (select items first)"),
    !targetKeys.length,
    async () => {
      const added = await plugin?.store?.addItemsToProject?.(targetKeys, proj.id);
      state.toast(
        added > 0
          ? L(`已将 ${added} 篇文献关联到「${proj.name}」`, `Linked ${added} item(s) to "${proj.name}"`)
          : L("文献已在当前项目中。", "Selected item(s) are already linked."),
      );
      await reloadData();
    },
  );

  addAct("check", L("一键收录 PDF 批注到证据库", "Harvest PDF Annotations"), !targetKeys.length, async () => {
    let count = 0;
    const existing = new Set((proj.clips || []).map((c) => c.annotationKey).filter(Boolean));
    for (const k of targetKeys) {
      const anns = plugin?.zotero?.harvestAnnotations?.(k) || [];
      for (const ann of anns) {
        if (ann.annotationKey && existing.has(ann.annotationKey)) continue;
        await plugin?.store?.addClip?.(ann, proj.id);
        count++;
      }
    }
    state.toast(count > 0 ? L(`已收录 ${count} 条 PDF 批注到项目证据库！`, `Harvested ${count} PDF annotation(s)!`) : L("暂无未收录的新批注。", "No new annotations found."));
    await reloadData();
  });

  addAct("document", L("提取 PDF 全文摘要写入项目笔记", "Extract PDF Excerpt to Notes"), !targetKeys.length, async () => {
    const fk = targetKeys[0];
    const ft = await plugin?.zotero?.extractFullText?.(fk, 30);
    if (!ft?.text) { state.toast(L("未能提取到 PDF 文本或摘要。", "No extractable PDF text or abstract.")); return; }
    const excerpt = ft.text.replace(/\s+/g, " ").slice(0, 460);
    const block = `\n\n### ${L("全文提取摘录", "Full-Text Excerpt")}: ${ft.title} (${ft.charCount})\n> ${excerpt}…\n`;
    await plugin?.store?.updateProjectMeta?.(proj.id, { projectNotes: (proj.projectNotes || "").trimEnd() + block });
    state.drawer = "notes";
    state.toast(L(`已提取 ${ft.charCount} 字并追加到项目笔记！`, `Extracted ${ft.charCount} chars to Project Notes!`));
    await reloadData();
  });

  addAct("prompt", L("发送全文给右侧智能体精读", "Send Full Text to Agent"), !targetKeys.length, async () => {
    const fk = targetKeys[0];
    const ft = await plugin?.zotero?.extractFullText?.(fk, 25);
    if (!ft?.text) { state.toast(L("未能提取到 PDF 文本或摘要。", "No extractable PDF text or abstract.")); return; }
    const rootBr = proj.branches.find((b) => b.id === state.activeBranchId) || proj.branches[0];
    if (rootBr) {
      const noteMsg = `**【${L("PDF 全文载入", "Loaded PDF Full Text")}：${ft.title}（${ft.charCount} · ${ft.source}）】**\n\n${ft.text.slice(0, 3600)}${ft.text.length > 3600 ? "\n\n…" : ""}`;
      await plugin?.store?.appendBranchMessage?.(proj.id, rootBr.id, "note", noteMsg, [fk]);
      state.activeBranchId = rootBr.id;
    }
    state.drawer = "agent";
    state.toast(L(`已将《${ft.title.slice(0, 24)}》全文载入智能体分支上下文！`, `Loaded "${ft.title.slice(0, 24)}" into Agent branch!`));
    await reloadData();
  });

  pop.appendChild(el("div", { class: "pop-sep" }));
  addAct("book", L("浏览 Zotero 文库全部分类", "Browse Zotero Library"), false, () => state.setRoute("library"));
  if (proj.zoteroCollectionKey) {
    addAct("folder", L("定位本项目在 Rho-research 中的分类", "Locate Project in Rho-research"), false, () => {
      const ok = plugin?.zotero?.selectCollectionByKey?.(proj.zoteroCollectionKey);
      if (!ok) {
        state.activeCollectionKey = proj.zoteroCollectionKey!;
        state.setRoute("library");
      }
    });
  }
  addAct("sidebar", L("切换 Zotero 主界面「随行侧栏」 (Alt+Shift+S)", "Toggle Zotero Copilot Sidebar (Alt+Shift+S)"), false, () => {
    plugin?.zotero?.toggleSidePanel?.();
    state.toast(L("已切换 Zotero 主窗口随行研究侧栏。", "Toggled Zotero Copilot Sidebar."));
  });

  backdrop.addEventListener("click", close);
  root.append(backdrop, pop);
}

function updateTopbar(proj: ResearchProject | null): void {
  const isHome = state.route === "home" || !proj;
  document.getElementById("topbar-home-crumb")!.hidden = !isHome;
  document.getElementById("place-tabs")!.hidden = isHome;
  document.getElementById("btn-live-zotero-ctx")!.hidden = isHome;
  document.getElementById("btn-topbar-views")!.hidden = isHome || state.route !== "studio";
  document.getElementById("btn-topbar-import")!.hidden = isHome;
  document.getElementById("btn-toggle-notes")!.hidden = isHome;
  document.getElementById("btn-toggle-agent")!.hidden = isHome;

  if (!isHome) {
    const liveBtn = document.getElementById("btn-live-zotero-ctx")!;
    const liveLbl = document.getElementById("live-ctx-label")!;
    const live = getPlugin()?.zotero?.getLiveContext?.();
    if (live?.readerTitle) {
      liveBtn.dataset.live = "active";
      liveLbl.textContent = L(
        `阅读中：${live.readerTitle.slice(0, 16)}${live.readerTitle.length > 16 ? "…" : ""}`,
        `Reading: ${live.readerTitle.slice(0, 16)}${live.readerTitle.length > 16 ? "…" : ""}`,
      );
    } else if (live?.selectedCount > 0) {
      liveBtn.dataset.live = "active";
      liveLbl.textContent = L(`Zotero 已选 ${live.selectedCount} 篇`, `Selected (${live.selectedCount})`);
    } else {
      liveBtn.dataset.live = "idle";
      liveLbl.textContent = L("Zotero 联动", "Zotero Sync");
    }
  }

  document.querySelectorAll<HTMLElement>(".place-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.route === state.route);
  });

  const bn = document.getElementById("btn-toggle-notes")!;
  bn.classList.toggle("active", state.drawer === "notes");
  bn.setAttribute("aria-expanded", String(state.drawer === "notes"));

  const ba = document.getElementById("btn-toggle-agent")!;
  ba.classList.toggle("active", state.drawer === "agent");
  ba.setAttribute("aria-expanded", String(state.drawer === "agent"));
}

function renderApp(): void {
  applyWorkspaceLocale();
  const proj = getActiveProj();
  updateTopbar(proj);
  renderSidebar(proj);

  const stage = document.getElementById("main-stage")!;
  const drawer = document.getElementById("side-drawer")!;
  const resizer = document.getElementById("drawer-resizer");

  if (state.route === "home" || !proj) {
    drawer.hidden = true;
    if (resizer) resizer.hidden = true;
    renderHomeView(stage, state);
    return;
  }

  try {
    switch (state.route) {
      case "overview": renderOverviewView(stage, proj, state); break;
      case "studio": renderStudioView(stage, proj, state); break;
      case "library": renderZoteroLibraryView(stage, proj, state); break;
      case "graph": renderGraphView(stage, proj, state); break;
      case "research": renderResearchView(stage, proj, state); break;
      case "skills": renderSkillsView(stage, proj, state); break;
      case "review": renderReviewView(stage, proj, state); break;
    }
  } catch (err) {
    stage.textContent = "";
    const errBox = el("div", { class: "empty-state", style: "margin:auto;" });
    errBox.append(
      el("strong", { style: "color:var(--color-failed-strong);" }, L(`当前视图渲染异常：${err}`, `View render error: ${err}`)),
      el("span", {}, L("点击下方按钮重试或切换其他页面，不影响项目数据安全。", "Click retry or switch tabs; your project data is safe.")),
    );
    const bRetry = el("button", { type: "button", class: "primary" }, L("重新渲染视图", "Retry Render"));
    bRetry.addEventListener("click", () => renderApp());
    errBox.appendChild(bRetry);
    stage.appendChild(errBox);
    state.showError(L(`视图渲染异常：${err}`, `View render error: ${err}`));
  }
  drawer.style.flexBasis = `${state.drawerWidth}px`;
  drawer.style.width = `${state.drawerWidth}px`;
  try {
    renderSideDrawer(drawer, proj, state);
  } catch (err) {
    state.showError(L(`侧边面板渲染异常：${err}`, `Drawer render error: ${err}`));
  }
  if (resizer) resizer.hidden = drawer.hidden;
}

let reloading = false;
async function reloadData(opts?: { soft?: boolean }): Promise<void> {
  if (reloading) return;
  const plugin = getPlugin();
  const dot = document.getElementById("conn-dot");
  const lbl = document.getElementById("conn-label");
  if (!plugin?.store) {
    if (dot) dot.className = "status-dot err";
    if (lbl) lbl.textContent = L("等待连接 Zotero 插件内核…", "Connecting to Zotero plugin…");
    state.showError(L("尚未检测到 Zotero-Rho-research 主模块，请确认插件已在 Zotero 中启用并重启。", "Zotero-Rho-research backend not detected. Ensure the add-on is enabled."));
    return;
  }
  reloading = true;
  try {
    syncUiLangFromHost();
    state.clearError();
    state.ws = await plugin.store.loadWorkspace();
    const proj = getActiveProj();
    if (proj) {
      state.papers = hydratePapers(proj);
      state.evidence = collectEvidence(proj, state.papers);
      state.files = await plugin.store.listProjectFiles(proj.id);
    }
    if (dot) dot.className = "status-dot ok";
    if (lbl) {
      lbl.textContent = plugin.native?.getSettings?.()?.aiEnabled
        ? L("原生就绪 · AI 已开启", "Ready · AI Enabled")
        : L("已就绪 · 零依赖", "Ready · Standalone");
    }

    const active = document.activeElement;
    const isEditing = active && (active.tagName === "TEXTAREA" || (active.tagName === "INPUT" && (active as HTMLInputElement).type === "text"));
    if (opts?.soft && isEditing) {
      applyWorkspaceLocale();
      renderSidebar(proj);
    } else {
      renderApp();
    }
  } catch (err) {
    if (dot) dot.className = "status-dot err";
    if (lbl) lbl.textContent = L("加载异常", "Load Error");
    state.showError(L(`工作区数据加载失败：${err}`, `Failed to load workspace: ${err}`));
  } finally {
    reloading = false;
  }
}

let shellBound = false;
function bindShell(): void {
  if (shellBound) return;
  shellBound = true;
  hydrateStaticIcons();
  applyWorkspaceLocale();

  document.getElementById("btn-brand-home")!.addEventListener("click", () => state.setRoute("home"));
  document.getElementById("btn-cmd-palette")!.addEventListener("click", () => openCommandPalette(getActiveProj(), state));
  document.getElementById("btn-toggle-nav")!.addEventListener("click", () => {
    state.navCollapsed = !state.navCollapsed;
    renderSidebar(getActiveProj());
  });
  document.getElementById("btn-sidebar-refresh")!.addEventListener("click", () => void reloadData());
  document.getElementById("btn-settings-tools")!.addEventListener("click", (ev) => {
    ev.stopPropagation();
    openSettingsPopover(ev.currentTarget as HTMLElement);
  });

  document.querySelectorAll<HTMLElement>(".place-tab").forEach((btn) => {
    btn.addEventListener("click", () => state.setRoute(btn.dataset.route as RouteKey));
  });

  document.getElementById("btn-topbar-views")!.addEventListener("click", () => {
    state.openTab({ id: "notebook", kind: "notebook", title: L("笔记本与终端", "Notebook & Shell") });
    state.openTab({ id: "chart", kind: "chart", title: L("交互图表", "Charts") });
    state.openTab({ id: "manuscript", kind: "manuscript", title: L("终稿写作", "Manuscript") });
    state.setRoute("studio");
    state.toast(L("已在工作台打开常用视图标签。", "Opened core Studio views."));
  });

  document.getElementById("btn-topbar-import")!.addEventListener("click", async () => {
    const z = getZotero();
    const plugin = getPlugin();
    const sel: any[] = z?.getActiveZoteroPane?.()?.getSelectedItems?.() || [];
    const keys = sel.filter((i) => i?.isRegularItem?.()).map((i) => i.key);
    if (!keys.length) { state.toast(L("请先在 Zotero 文献库中选中常规文献条目。", "Select one or more regular Zotero items first.")); return; }
    try {
      const added = await plugin.store.addItemsToProject(keys);
      state.toast(added > 0 ? L(`已导入 ${added} 篇文献到当前项目。`, `Imported ${added} item(s) to this project.`) : L("所选文献已在当前项目中。", "Selected items are already in this project."));
      await reloadData();
    } catch (err) {
      state.showError(L(`导入文献失败：${err}`, `Failed to import items: ${err}`));
    }
  });

  document.getElementById("btn-live-zotero-ctx")!.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const proj = getActiveProj();
    if (proj) openLiveZoteroPopover(ev.currentTarget as HTMLElement, proj);
  });

  document.getElementById("btn-topbar-help")!.addEventListener("click", () => openShortcutsHelpModal(state));

  // Smooth drag-to-resize right drawer
  const resizer = document.getElementById("drawer-resizer");
  const drawerEl = document.getElementById("side-drawer");
  if (resizer && drawerEl) {
    let draggingDrawer = false;
    resizer.addEventListener("pointerdown", (ev) => {
      draggingDrawer = true;
      resizer.setPointerCapture(ev.pointerId);
    });
    resizer.addEventListener("pointermove", (ev) => {
      if (!draggingDrawer) return;
      const nextW = Math.max(280, Math.min(680, Math.round(window.innerWidth - ev.clientX)));
      state.drawerWidth = nextW;
      drawerEl.style.flexBasis = `${nextW}px`;
      drawerEl.style.width = `${nextW}px`;
    });
    resizer.addEventListener("pointerup", () => {
      if (!draggingDrawer) return;
      draggingDrawer = false;
      try { localStorage.setItem(DRAWER_W_KEY, String(state.drawerWidth)); } catch {}
    });
  }

  window.addEventListener("rho:open-agent-engine", (ev: any) => {
    const engine = ev?.detail?.engine;
    if (engine) selectAgentEngineWithSkill(engine, ev?.detail?.skill);
    state.drawer = "agent";
    renderApp();
  });

  window.addEventListener("rho:send-to-notebook", (ev: any) => {
    const detail = ev?.detail;
    const proj = getActiveProj();
    const plugin = getPlugin();
    if (!detail?.code || !proj || !plugin?.store) return;
    void (async () => {
      const lang: "js" | "r" | "python" = detail.lang || "js";
      const cells = Array.isArray(proj.notebookCells) ? [...proj.notebookCells] : [];
      const newCell: any = {
        id: `cell_${Date.now().toString(36)}`,
        title: L(`来自对话/文档的 ${lang.toUpperCase()} 代码片段`, `${lang.toUpperCase()} Snippet from Chat/Doc`),
        lang,
        code: String(detail.code),
        stdout: "",
        stderr: "",
        exitCode: null,
        durationMs: 0,
        plots: [],
        variables: {},
        updatedAt: new Date().toISOString(),
      };
      if (lang === "js" && plugin.workers?.runJs) {
        const r = await plugin.workers.runJs(newCell.code, proj.id, state.papers);
        newCell.stdout = r.stdout || "";
        newCell.stderr = r.stderr || "";
        newCell.exitCode = r.exitCode;
        newCell.durationMs = r.durationMs || 0;
        newCell.variables = r.variables || {};
        await plugin.store.recordRun(proj.id, { kind: "js", codeOrCmd: newCell.code, ...r });
      }
      cells.push(newCell);
      await plugin.store.saveNotebookCells(proj.id, cells);
      state.openTab({ id: "notebook", kind: "notebook", title: L("笔记本与终端", "Notebook & Shell") }, "left");
      state.route = "studio";
      await reloadData();
      state.toast(
        lang === "js"
          ? L("已送入笔记本单元格并完成运行！", "Sent to Notebook and executed!")
          : L(`已送入笔记本 ${lang.toUpperCase()} 单元格，点击「运行」即可执行！`, `Added ${lang.toUpperCase()} cell to Notebook — click Run!`),
      );
    })();
  });

  document.getElementById("btn-toggle-notes")!.addEventListener("click", () => {
    state.drawer = state.drawer === "notes" ? null : "notes";
    renderApp();
  });

  document.getElementById("btn-toggle-agent")!.addEventListener("click", () => {
    state.drawer = state.drawer === "agent" ? null : "agent";
    renderApp();
  });

  document.getElementById("error-banner-retry")!.addEventListener("click", () => void reloadData());
  document.getElementById("error-banner-close")!.addEventListener("click", () => state.clearError());

  document.addEventListener("keydown", (ev) => {
    const mod = ev.ctrlKey || ev.metaKey;
    const key = (ev.key || "").toLowerCase();
    const tgt = ev.target as HTMLElement | null;
    const typing = Boolean(tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA" || tgt.tagName === "SELECT" || tgt.isContentEditable));

    if (mod && key === "k") {
      ev.preventDefault();
      openCommandPalette(getActiveProj(), state);
      return;
    }
    if (mod && key === "/") {
      ev.preventDefault();
      if (getActiveProj()) {
        state.drawer = state.drawer === "agent" ? null : "agent";
        renderApp();
      }
      return;
    }
    if (mod && key === "b" && !typing) {
      ev.preventDefault();
      state.navCollapsed = !state.navCollapsed;
      renderSidebar(getActiveProj());
      return;
    }
    if (mod && key === "j") {
      ev.preventDefault();
      if (getActiveProj()) {
        state.openTab({ id: "notebook", kind: "notebook", title: L("笔记本与终端", "Notebook & Shell") });
        state.setRoute("studio");
      }
      return;
    }
    if (mod && key === "s") {
      ev.preventDefault();
      const proj = getActiveProj();
      if (proj) {
        if (state.lastActiveEditor?.el?.isConnected) {
          state.lastActiveEditor.el.dispatchEvent(new Event("input", { bubbles: true }));
          state.lastActiveEditor.el.dispatchEvent(new Event("change", { bubbles: true }));
        }
        state.toast(L("已同步保存当前工作区更改。", "Workspace changes saved."));
      }
      return;
    }
    if (!mod && !ev.altKey && ev.key === "?" && !typing) {
      ev.preventDefault();
      openShortcutsHelpModal(state);
    }
  });

  const plugin = getPlugin();
  const unsub = plugin?.store?.subscribe?.(() => void reloadData({ soft: true }));
  window.addEventListener("pagehide", () => {
    stopManuscriptPoller();
    try { unsub?.(); } catch {}
  }, { once: true });
}

let bootFallbackTimer: number | null = null;
(window as any).__rhoBootWorkspace = (injectedZotero: any, injectedPlugin: any) => {
  if (bootFallbackTimer !== null) {
    window.clearTimeout(bootFallbackTimer);
    bootFallbackTimer = null;
  }
  (window as any).__rhoInjectedZotero = injectedZotero;
  (window as any).__rhoInjectedPlugin = injectedPlugin;
  syncUiLangFromHost();
  bindShell();
  void reloadData();
};

bindShell();
if (getPlugin()?.store) {
  void reloadData();
} else {
  bootFallbackTimer = window.setTimeout(() => {
    bootFallbackTimer = null;
    if (!getPlugin()?.store) return;
    void reloadData();
  }, 180);
}

// Keep unused import check happy
void isEn;
