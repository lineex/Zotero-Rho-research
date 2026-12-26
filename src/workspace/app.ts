import { flattenBranchTree } from "../core/index";
import type { ResearchProject } from "../runtime/store";
import {
  AppState,
  CATEGORY_ZH,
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
  relativeTimeZh,
  RouteKey,
  showInlineToast,
  StudioTab,
  ThemePreset,
} from "./context";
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

const THEME_PRESETS: Array<{ id: ThemePreset; label: string; dot: string }> = [
  { id: "ink", label: "墨靛", dot: "#5046c8" },
  { id: "sage", label: "鼠尾草绿", dot: "#1e6b52" },
  { id: "warm-paper", label: "暖纸", dot: "#9c4f24" },
  { id: "graphite", label: "石墨灰", dot: "#2558b8" },
  { id: "obsidian", label: "黑曜石", dot: "#4f46e5" },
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
  leftTabs: [{ id: "files", kind: "files", title: "文件" }],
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
      state.toast(`已插入至「${tgt.label}」光标处。`);
      return;
    }
    const plugin = getPlugin();
    await plugin?.store?.updateManuscript?.(proj.id, { content: `${proj.manuscript.content.trimEnd()}\n\n${text}\n` });
    state.toast(`已写入「${labelHint || "终稿写作"}」（打开工作台即可继续编辑）。`);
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
    head.appendChild(el("span", { class: "section-label" }, "项目"));
    const addBtn = el("button", { type: "button", class: "icon-button nav-add", title: "新建项目" });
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

  // Project Switcher dropdown button matching 04_rich_overview.png
  const swBtn = el("button", { type: "button", class: "proj-switcher", title: "切换项目" });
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

  // 1. 对话 (Recursive 32-level branch tree)
  const convSec = el("div", { class: "nav-section" });
  const cHead = el("div", { class: "nav-heading" });
  cHead.appendChild(el("span", { class: "section-label" }, "对话"));
  const cAdd = el("button", { type: "button", class: "icon-button nav-add", title: "新建根对话分支" });
  cAdd.appendChild(icon("plus", 14));
  cAdd.addEventListener("click", async () => {
    const title = await modalPrompt("新建根对话分支", "分支标题", "", "例如：主结果独立复核");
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
    convSec.appendChild(el("p", { class: "nav-empty-note" }, "暂无对话分支"));
  } else {
    for (const { branch, depth } of flat.slice(0, 20)) {
      const btn = el("button", {
        type: "button",
        class: `nav-branch-row${state.drawer === "agent" && state.activeBranchId === branch.id ? " active" : ""}`,
        style: `padding-left:${6 + Math.min(depth * 11, 55)}px;`,
        title: `${branch.title}\n${branch.messages.length} 条消息`,
      });
      const pending = (branch.handoffs || []).filter((h) => h.decision === "pending").length;
      btn.append(
        el("span", { class: `nav-branch-tag${branch.parentId ? " sub" : ""}` }, branch.parentId ? "分支" : "主支"),
        el("span", { class: "nav-branch-title" }, branch.title),
      );
      if (pending > 0) btn.appendChild(el("span", { class: "nav-branch-tag warn" }, String(pending)));
      else btn.appendChild(el("span", { class: "nav-when" }, relativeTimeZh(branch.updatedAt)));
      btn.addEventListener("click", () => {
        state.activeBranchId = branch.id;
        state.drawer = "agent";
        renderApp();
      });
      convSec.appendChild(btn);
    }
  }
  scroll.appendChild(convSec);

  // 2. 工作区
  const wsSec = el("div", { class: "nav-section" });
  const wHead = el("div", { class: "nav-heading" });
  wHead.appendChild(el("span", { class: "section-label" }, "工作区"));
  wsSec.appendChild(wHead);
  const wsBtn = el("button", { type: "button", class: `nav-row${state.route === "studio" ? " active" : ""}` });
  wsBtn.append(icon("layout", 15), el("span", { class: "nav-row-name" }, "工作区"), el("span", { class: "nav-row-count" }, String(state.leftTabs.length + (state.splitOpen ? state.rightTabs.length : 0))));
  wsBtn.addEventListener("click", () => state.setRoute("studio"));
  wsSec.appendChild(wsBtn);
  scroll.appendChild(wsSec);

  // 3. 来源 (文件分类 + 变量)
  const srcSec = el("div", { class: "nav-section" });
  const sHead = el("div", { class: "nav-heading" });
  sHead.appendChild(el("span", { class: "section-label" }, "来源"));
  const sAdd = el("button", { type: "button", class: "icon-button nav-add", title: "附加本地源文件夹 (@alias)" });
  sAdd.appendChild(icon("plus", 14));
  sAdd.addEventListener("click", async () => {
    const dir = await plugin?.actions?.pickFolder?.("选择要附加的本地源文件夹");
    if (!dir) return;
    const alias = await modalPrompt("附加源目录别名", "别名（用于 @alias 引用）", "data");
    if (!alias) return;
    await plugin?.store?.attachSourceFolder?.(proj.id, alias, dir);
    state.toast(`已附加源目录 @${alias}`);
    await reloadData();
  });
  sHead.appendChild(sAdd);
  srcSec.appendChild(sHead);

  // 文件折叠行
  const fWrap = el("div", { class: "nav-folding" });
  const fBtn = el("button", { type: "button", class: "nav-row" });
  fBtn.append(icon("folder", 15), el("span", { class: "nav-row-name" }, "文件"), el("span", { class: "nav-row-count" }, String(state.files.length)));
  fBtn.addEventListener("click", () => {
    state.filesFilter = "all";
    state.openTab({ id: "files", kind: "files", title: "文件" });
    state.setRoute("studio");
  });
  const fOpen = expandedGroups.has("files");
  const fFold = el("button", { type: "button", class: "icon-button nav-fold", "aria-expanded": String(fOpen), title: fOpen ? "收起文件分类" : "展开文件分类" });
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
      r.append(icon(c.ico, 14), el("span", { class: "nav-row-name" }, CATEGORY_ZH[c.id]), el("span", { class: "nav-row-count" }, String(cnt)));
      r.addEventListener("click", () => {
        if (c.id === "references") {
          state.researchTab = "papers";
          state.setRoute("research");
        } else {
          state.filesFilter = c.id;
          state.openTab({ id: "files", kind: "files", title: "文件" });
          state.setRoute("studio");
        }
      });
      subGrp.appendChild(r);
    }
    srcSec.appendChild(subGrp);
  }

  // 变量折叠行
  const latestVars = proj.runs[0]?.variables || {};
  const varEntries = Object.entries(latestVars);
  const vOpen = expandedGroups.has("vars");
  const vWrap = el("div", { class: "nav-folding" });
  const vBtn = el("button", { type: "button", class: "nav-row" });
  vBtn.append(icon("list", 15), el("span", { class: "nav-row-name" }, "变量"), el("span", { class: "nav-row-count" }, String(varEntries.length)));
  vBtn.addEventListener("click", () => {
    state.openTab({ id: "notebook", kind: "notebook", title: "笔记本与终端" });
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
      vl.appendChild(el("li", { class: "nav-empty-note" }, "运行笔记本单元格后显示变量"));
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

  // Zotero 分类折叠行（点击直达 Zotero 文库视图）
  const zCols = listZoteroCollectionsTree();
  const cOpen = expandedGroups.has("zcols");
  const zWrap = el("div", { class: "nav-folding" });
  const zBtn = el("button", { type: "button", class: `nav-row${state.route === "library" ? " active" : ""}` });
  zBtn.append(icon("book", 15), el("span", { class: "nav-row-name" }, "Zotero 分类"), el("span", { class: "nav-row-count" }, String(zCols.length)));
  zBtn.addEventListener("click", () => { state.activeCollectionKey = "__all__"; state.setRoute("library"); });
  const zFold = el("button", { type: "button", class: "icon-button nav-fold", "aria-expanded": String(cOpen), title: cOpen ? "收起 Zotero 分类" : "展开 Zotero 分类" });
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
      zl.appendChild(el("li", { class: "nav-empty-note" }, "暂无 Zotero 分类"));
    } else {
      for (const c of zCols.slice(0, 24)) {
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

  pop.appendChild(el("div", { class: "pop-label" }, "切换项目"));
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
  bNew.append(icon("plus", 14), el("span", {}, "新建项目…"));
  bNew.addEventListener("click", () => { root.textContent = ""; void triggerCreateProject(state); });

  const bDir = el("button", { type: "button", class: "pop-item" });
  bDir.append(icon("folder", 14), el("span", {}, "打开本地文件夹…"));
  bDir.addEventListener("click", () => { root.textContent = ""; void triggerOpenFolderProject(state); });

  const bAll = el("button", { type: "button", class: "pop-item" });
  bAll.append(icon("home", 14), el("span", {}, "返回所有项目"));
  bAll.addEventListener("click", () => { root.textContent = ""; state.setRoute("home"); });

  pop.append(bNew, bDir, bAll);
  backdrop.addEventListener("click", () => { root.textContent = ""; });
  root.append(backdrop, pop);
}

function openSettingsPopover(anchor: HTMLElement): void {
  const plugin = getPlugin();
  const z = getZotero();
  const proj = getActiveProj();
  const root = document.getElementById("popover-root")!;
  root.textContent = "";
  anchor.setAttribute("aria-expanded", "true");
  const backdrop = el("div", { class: "pop-backdrop" });
  const pop = el("div", { class: "nav-tools-pop" });
  const rect = anchor.getBoundingClientRect();
  pop.style.left = `${rect.left}px`;
  pop.style.bottom = `${window.innerHeight - rect.top + 6}px`;

  const close = () => { root.textContent = ""; anchor.setAttribute("aria-expanded", "false"); };
  const addItem = (ico: Parameters<typeof icon>[0], label: string, fn: () => void) => {
    const b = el("button", { type: "button", class: "pop-item" });
    b.append(icon(ico, 14.5), el("span", {}, label));
    b.addEventListener("click", () => { close(); fn(); });
    pop.appendChild(b);
  };

  if (proj) {
    addItem("folder", "绑定项目本地目录…", async () => {
      const dir = await plugin?.actions?.pickFolder?.("选择项目本地目录");
      if (!dir) return;
      await plugin?.store?.updateProjectMeta?.(proj.id, { folderPath: dir });
      state.toast(`已绑定目录：${dir}`);
      await reloadData();
    });
    addItem("plus", "加载完整示例研究文件包", async () => {
      const r = await plugin?.store?.populateSampleResearchPack?.(proj.id, false);
      state.toast(`示例包已加载：新建 ${r?.created?.length ?? 0} 个文件，跳过 ${r?.skipped?.length ?? 0} 个已有文件。`);
      await reloadData();
    });
    addItem("book", "浏览 Zotero 分类与引用", () => state.setRoute("library"));
    addItem("book", "关联 Zotero 当前分类", async () => {
      const col = z?.getActiveZoteroPane?.()?.getSelectedCollection?.();
      if (!col) { state.toast("请先在 Zotero 左侧栏选中一个分类。"); return; }
      await plugin?.store?.linkCollectionToProject?.(col.key, proj.id);
      state.toast(`已关联分类「${col.name}」`);
      await reloadData();
    });
    addItem("check", "环境检测与路径自动寻找", () => openRuntimeSettingsModal(state));
    addItem("book", "切换 Zotero 主窗口随行侧栏 (Alt+Shift+S)", () => {
      plugin?.zotero?.toggleSidePanel?.();
      state.toast("已切换 Zotero 主窗口随行研究侧栏。");
    });
    addItem("question", "快捷键与全功能操作指南 (?)", () => openShortcutsHelpModal(state));
    addItem("download", "导出完整证据包 (.zip)", () => void exportEvidenceBundleZip(proj, state));
    addItem("tool", "重命名当前项目", async () => {
      const name = await modalPrompt("重命名项目", "新项目名称", proj.name);
      if (!name) return;
      await plugin?.store?.updateProjectMeta?.(proj.id, { name });
      await reloadData();
    });
    pop.appendChild(el("div", { class: "pop-sep" }));
  }

  addItem("tool", "插件首选项（AI / 本地 R / 接口）", () => plugin?.actions?.openSettings?.());
  pop.appendChild(el("div", { class: "pop-sep" }));

  // Exact 11_settings_pop.png Appearance section!
  pop.appendChild(el("div", { class: "pop-label" }, "外观 · 颜色模式"));
  const scRow = el("div", { class: "theme-scheme-row" });
  for (const [id, lbl] of [["system", "系统"], ["light", "浅色"], ["dark", "深色"]] as const) {
    const b = el("button", { type: "button", class: `swatch-btn${state.scheme === id ? " active" : ""}`, style: "justify-content:center;" }, lbl);
    b.addEventListener("click", () => { state.scheme = id; applyTheme(state.theme, state.scheme); close(); });
    scRow.appendChild(b);
  }
  pop.appendChild(scRow);

  pop.appendChild(el("div", { class: "pop-label" }, "主题配色"));
  const thGrid = el("div", { class: "theme-preset-grid" });
  for (const p of THEME_PRESETS) {
    const b = el("button", { type: "button", class: `swatch-btn${state.theme === p.id ? " active" : ""}` });
    b.append(el("span", { class: "swatch-dot", style: `background:${p.dot};` }), document.createTextNode(p.label));
    b.addEventListener("click", () => { state.theme = p.id; applyTheme(state.theme, state.scheme); close(); });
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

  pop.appendChild(el("div", { class: "pop-label" }, "Zotero 实时焦点联动"));
  const summaryBox = el("div", { style: "padding:6px 9px;font-size:12px;line-height:1.45;color:var(--color-ink);background:var(--color-well);border-radius:7px;margin:2px 4px 4px;" });
  if (live.readerTitle) {
    summaryBox.textContent = `正在阅读 PDF：${live.readerTitle}`;
  } else if (live.selectedCount > 0) {
    summaryBox.textContent = `Zotero 已选中 ${live.selectedCount} 篇：${live.selectedTitles.slice(0, 2).join("；")}${live.selectedCount > 2 ? "…" : ""}`;
  } else {
    summaryBox.textContent = "提示：在 Zotero 主界面选中任意文献或打开 PDF 阅读器，即可在此一键加入项目、收录批注或提取全文。";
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

  addAct("plus", targetKeys.length ? `加入当前项目（${targetKeys.length} 篇）` : "加入当前项目（请先在 Zotero 选中条目）", !targetKeys.length, async () => {
    const added = await plugin?.store?.addItemsToProject?.(targetKeys, proj.id);
    state.toast(added > 0 ? `已将 ${added} 篇文献关联到「${proj.name}」` : "文献已在当前项目中。");
    await reloadData();
  });

  addAct("check", "一键收录 PDF 批注到证据库", !targetKeys.length, async () => {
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
    state.toast(count > 0 ? `已收录 ${count} 条 PDF 批注到项目证据库！` : "暂无未收录的新批注。");
    await reloadData();
  });

  addAct("document", "提取 PDF 全文摘要写入项目笔记", !targetKeys.length, async () => {
    const fk = targetKeys[0];
    const ft = await plugin?.zotero?.extractFullText?.(fk, 30);
    if (!ft?.text) { state.toast("未能提取到 PDF 文本或摘要。"); return; }
    const excerpt = ft.text.replace(/\s+/g, " ").slice(0, 460);
    const block = `\n\n### 全文提取摘录：${ft.title}（${ft.charCount} 字）\n> ${excerpt}…\n`;
    await plugin?.store?.updateProjectMeta?.(proj.id, { projectNotes: (proj.projectNotes || "").trimEnd() + block });
    state.drawer = "notes";
    state.toast(`已提取 ${ft.charCount} 字并追加到项目笔记！`);
    await reloadData();
  });

  addAct("prompt", "发送全文给右侧智能体精读", !targetKeys.length, async () => {
    const fk = targetKeys[0];
    const ft = await plugin?.zotero?.extractFullText?.(fk, 25);
    if (!ft?.text) { state.toast("未能提取到 PDF 文本或摘要。"); return; }
    const rootBr = proj.branches.find((b) => b.id === state.activeBranchId) || proj.branches[0];
    if (rootBr) {
      const noteMsg = `**【PDF 全文载入：${ft.title}（${ft.charCount} 字 · 来源 ${ft.source}）】**\n\n${ft.text.slice(0, 3600)}${ft.text.length > 3600 ? "\n\n…（已载入核心前文，可继续提问细节）" : ""}`;
      await plugin?.store?.appendBranchMessage?.(proj.id, rootBr.id, "note", noteMsg, [fk]);
      state.activeBranchId = rootBr.id;
    }
    state.drawer = "agent";
    state.toast(`已将《${ft.title.slice(0, 24)}》全文载入智能体分支上下文！`);
    await reloadData();
  });

  pop.appendChild(el("div", { class: "pop-sep" }));
  addAct("book", "浏览 Zotero 文库全部分类", false, () => state.setRoute("library"));
  addAct("sidebar", "切换 Zotero 主界面「随行侧栏」 (Alt+Shift+S)", false, () => {
    plugin?.zotero?.toggleSidePanel?.();
    state.toast("已切换 Zotero 主窗口随行研究侧栏。");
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
      liveLbl.textContent = `阅读中：${live.readerTitle.slice(0, 16)}${live.readerTitle.length > 16 ? "…" : ""}`;
    } else if (live?.selectedCount > 0) {
      liveBtn.dataset.live = "active";
      liveLbl.textContent = `Zotero 已选 ${live.selectedCount} 篇`;
    } else {
      liveBtn.dataset.live = "idle";
      liveLbl.textContent = "Zotero 联动";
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
      el("strong", { style: "color:var(--color-failed-strong);" }, `当前视图渲染异常：${err}`),
      el("span", {}, "点击下方按钮重试或切换其他页面，不影响项目数据安全。"),
    );
    const bRetry = el("button", { type: "button", class: "primary" }, "重新渲染视图");
    bRetry.addEventListener("click", () => renderApp());
    errBox.appendChild(bRetry);
    stage.appendChild(errBox);
    state.showError(`视图渲染异常：${err}`);
  }
  drawer.style.flexBasis = `${state.drawerWidth}px`;
  drawer.style.width = `${state.drawerWidth}px`;
  try {
    renderSideDrawer(drawer, proj, state);
  } catch (err) {
    state.showError(`侧边面板渲染异常：${err}`);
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
    if (lbl) lbl.textContent = "等待连接 Zotero 插件内核…";
    state.showError("尚未检测到 Zotero-Rho-research 主模块，请确认插件已在 Zotero 中启用并重启。");
    return;
  }
  reloading = true;
  try {
    state.clearError();
    state.ws = await plugin.store.loadWorkspace();
    const proj = getActiveProj();
    if (proj) {
      state.papers = hydratePapers(proj);
      state.evidence = collectEvidence(proj, state.papers);
      state.files = await plugin.store.listProjectFiles(proj.id);
    }
    if (dot) dot.className = "status-dot ok";
    if (lbl) lbl.textContent = plugin.native?.getSettings?.()?.aiEnabled ? "原生就绪 · AI 已开启" : "已就绪 · 零依赖";

    // Soft reload avoids clobbering active typing focus in editors/drawers!
    const active = document.activeElement;
    const isEditing = active && (active.tagName === "TEXTAREA" || (active.tagName === "INPUT" && (active as HTMLInputElement).type === "text"));
    if (opts?.soft && isEditing) {
      renderSidebar(proj);
    } else {
      renderApp();
    }
  } catch (err) {
    if (dot) dot.className = "status-dot err";
    if (lbl) lbl.textContent = "加载异常";
    state.showError(`工作区数据加载失败：${err}`);
  } finally {
    reloading = false;
  }
}

let shellBound = false;
function bindShell(): void {
  if (shellBound) return;
  shellBound = true;
  hydrateStaticIcons();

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
    state.openTab({ id: "notebook", kind: "notebook", title: "笔记本与终端" });
    state.openTab({ id: "chart", kind: "chart", title: "交互图表" });
    state.openTab({ id: "manuscript", kind: "manuscript", title: "终稿写作" });
    state.setRoute("studio");
    state.toast("已在工作台打开常用视图标签。");
  });

  document.getElementById("btn-topbar-import")!.addEventListener("click", async () => {
    const z = getZotero();
    const plugin = getPlugin();
    const sel: any[] = z?.getActiveZoteroPane?.()?.getSelectedItems?.() || [];
    const keys = sel.filter((i) => i?.isRegularItem?.()).map((i) => i.key);
    if (!keys.length) { state.toast("请先在 Zotero 文献库中选中常规文献条目。"); return; }
    try {
      const added = await plugin.store.addItemsToProject(keys);
      state.toast(added > 0 ? `已导入 ${added} 篇文献到当前项目。` : "所选文献已在当前项目中。");
      await reloadData();
    } catch (err) {
      state.showError(`导入文献失败：${err}`);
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

  // Listen to executable Markdown code-block "▶ 送入笔记本运行" events across the entire workspace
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
        title: `来自对话/文档的 ${lang.toUpperCase()} 代码片段`,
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
      state.openTab({ id: "notebook", kind: "notebook", title: "笔记本与终端" }, "left");
      state.route = "studio";
      await reloadData();
      state.toast(lang === "js" ? "已送入笔记本单元格并完成运行！" : `已送入笔记本 ${lang.toUpperCase()} 单元格，点击「运行」即可执行！`);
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
        state.openTab({ id: "notebook", kind: "notebook", title: "笔记本与终端" });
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
        state.toast("已同步保存当前工作区更改。");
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
// Explicit boot hook called by workbench.ts bridge injection (fixes Zotero 11 chrome tab timing!)
(window as any).__rhoBootWorkspace = (injectedZotero: any, injectedPlugin: any) => {
  if (bootFallbackTimer !== null) {
    window.clearTimeout(bootFallbackTimer);
    bootFallbackTimer = null;
  }
  (window as any).__rhoInjectedZotero = injectedZotero;
  (window as any).__rhoInjectedPlugin = injectedPlugin;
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
