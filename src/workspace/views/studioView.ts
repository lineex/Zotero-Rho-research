import {
  buildMatrixCSV,
  buildMatrixMarkdown,
  chiSquare2x2,
  computeCorrelationMatrix,
  diffTables,
  DocxInspection,
  linearRegression,
  mannWhitneyU,
  parseDelimitedTable,
  ParsedTable,
  profileTable,
  welchTTest,
} from "../../core/index";
import type { NotebookCell, ResearchProject } from "../../runtime/store";
import {
  AppState,
  classifyCategory,
  copyText,
  createStandaloneZoteroNote,
  el,
  FileCategory,
  formatBytes,
  getPlugin,
  renderSafeMarkdown,
  StudioTab,
  svgEl,
} from "../context";
import { categoryLabel, fileKindLabel, L, mediaStatusLabel, msStatusLabel } from "../i18n";
import { icon } from "../icons";
import { modalAlert, modalConfirm, modalForm, modalPrompt, openRuntimeSettingsModal } from "../modal";
import { renderZoteroLibraryView } from "./zoteroLibraryView";

// Per-file cache keyed by `${projId}:${path}` to avoid stale cross-file or cross-project bugs!
const tableCache = new Map<string, ParsedTable>();
let fileQuery = "";
let tablePage = 0;
let tablePageSize = 25;
let tableEditMode = false;
let tableFilter = "";
let tableSortCol: number | null = null;
let tableSortAsc = true;
let focusedTableCol: string | null = null;
let focusedTableRowIdx: number | null = null;
let chartType: "scatter" | "boxplot" | "bar" | "line" | "hist" | "pubyear" = "scatter";
let chartXCol = "";
let chartYCol = "";
let focusedChartSummary: { title: string; detail: string; rows: Array<Record<string, string>> } | null = null;
let consoleCmd = "";
let msPollTimer: number | null = null;
let msTocOpen = true;
const mdModeByTab = new Map<string, "split" | "edit" | "read">();
const htmlModeByTab = new Map<string, "preview" | "split" | "code">();
const scriptRunCache = new Map<string, any>();
let mediaActualSize = false;
let focusedMediaRegion: { filePath: string; x: number; y: number; w: number; h: number; label: string } | null = null;

function buildMarkdownFormattingBar(ta: HTMLTextAreaElement, onChanged: () => void): HTMLElement {
  const bar = el("div", { class: "md-fmt-bar", role: "toolbar", "aria-label": "Markdown 学术写作工具栏" });
  const wrapSelection = (before: string, after: string, placeholder: string) => {
    const s = ta.selectionStart ?? ta.value.length;
    const e = ta.selectionEnd ?? ta.value.length;
    const sel = ta.value.slice(s, e) || placeholder;
    ta.value = ta.value.slice(0, s) + before + sel + after + ta.value.slice(e);
    ta.selectionStart = s + before.length;
    ta.selectionEnd = s + before.length + sel.length;
    ta.focus();
    onChanged();
  };
  const insertBlock = (snippet: string) => {
    const s = ta.selectionStart ?? ta.value.length;
    const prefix = s > 0 && ta.value[s - 1] !== "\n" ? "\n" : "";
    ta.value = ta.value.slice(0, s) + prefix + snippet + ta.value.slice(s);
    ta.selectionStart = ta.selectionEnd = s + prefix.length + snippet.length;
    ta.focus();
    onChanged();
  };
  const addBtn = (label: string, title: string, fn: () => void) => {
    const b = el("button", { type: "button", class: "md-fmt-btn", title }, label);
    b.addEventListener("click", fn);
    bar.appendChild(b);
  };
  const addSep = () => bar.appendChild(el("span", { class: "md-fmt-sep" }));

  addBtn("H1", "一级标题", () => insertBlock("# 章节标题\n"));
  addBtn("H2", "二级标题", () => insertBlock("## 小节标题\n"));
  addBtn("H3", "三级标题", () => insertBlock("### 子标题\n"));
  addSep();
  addBtn("B 粗体", "加粗选中文本", () => wrapSelection("**", "**", "重点结论"));
  addBtn("I 斜体", "斜体（拉丁学名/统计符号）", () => wrapSelection("*", "*", "p"));
  addBtn("代码", "行内代码或变量名", () => wrapSelection("`", "`", "variable"));
  addBtn("引用块", "插入证据引用块", () => insertBlock("> 证据原文摘录 — [@citeKey, p.1]\n"));
  addSep();
  addBtn("• 列表", "无序要点列表", () => insertBlock("- 核心要点\n"));
  addBtn("☑ 待办", "核查待办事项", () => insertBlock("- [ ] 待核查事项\n"));
  addBtn("三线表", "插入学术 Markdown 对比表模板", () =>
    insertBlock("\n| 分组 | 样本量 (n) | 主要指标 (均值±SD) | 效应量 (95% CI) | p 值 |\n| :--- | :---: | :---: | :---: | :---: |\n| 对照组 | 10 | 4.09 ± 0.98 | 参考 | — |\n| 干预组 | 10 | 2.31 ± 0.46 | -1.78 (-2.51 ~ -1.05) | <0.001 |\n\n"),
  );
  addBtn("JS 统计块", "插入可一键送入笔记本运行的 JS 统计代码块", () =>
    insertBlock("\n```js\nconst tbl = parseCSV(await readFile(\"data/sample_cohort_v2.csv\"));\nprint(profile(tbl));\n```\n"),
  );
  addBtn("R 代码块", "插入可送入笔记本运行的 R 代码块", () =>
    insertBlock("\n```r\ndf <- read.csv(\"data/sample_cohort_v2.csv\")\nprint(summary(df))\n```\n"),
  );
  return bar;
}

export function stopManuscriptPoller(): void {
  if (msPollTimer) { window.clearInterval(msPollTimer); msPollTimer = null; }
}

export function renderStudioView(stage: HTMLElement, proj: ResearchProject, st: AppState): void {
  stage.textContent = "";
  stopManuscriptPoller();

  const wrap = el("div", { class: "studio-wrap" });

  // Sub-bar matching 08_rich_studio.png
  const subBar = el("div", { class: "studio-bar" });
  const totalViews = st.leftTabs.length + (st.splitOpen ? st.rightTabs.length : 0);
  subBar.appendChild(el("span", {}, L(`${totalViews} 个视图`, `${totalViews} view(s)`)));

  const rGrp = el("div", { class: "row", style: "gap:8px;" });
  const bTime = el("button", { type: "button", class: `small-button${st.studioTimelineOpen ? " primary" : ""}` }, L("按时间", "Timeline"));
  bTime.addEventListener("click", () => { st.studioTimelineOpen = !st.studioTimelineOpen; renderStudioView(stage, proj, st); });

  const modeSeg = el("div", { class: "seg-group" });
  const bSingle = el("button", { type: "button", class: `seg-btn${!st.splitOpen ? " active" : ""}` }, L("单栏工作台", "Single Pane"));
  const bSplit = el("button", { type: "button", class: `seg-btn${st.splitOpen ? " active" : ""}` }, L("左右分栏", "Split View"));
  bSingle.addEventListener("click", () => { st.splitOpen = false; renderStudioView(stage, proj, st); });
  bSplit.addEventListener("click", () => {
    st.splitOpen = true;
    if (!st.rightTabs.length) {
      st.rightTabs.push({ id: "manuscript", kind: "manuscript", title: L("终稿写作", "Manuscript") });
      st.activeRightTab = "manuscript";
    }
    renderStudioView(stage, proj, st);
  });
  modeSeg.append(bSingle, bSplit);
  rGrp.append(bTime, modeSeg);
  subBar.appendChild(rGrp);
  wrap.appendChild(subBar);

  if (st.studioTimelineOpen) {
    const tl = el("div", { class: "surface-card row", style: "margin:6px 10px 0;padding:8px 12px;gap:8px;overflow-x:auto;flex-wrap:nowrap;" });
    tl.appendChild(el("strong", { style: "font-size:12px;flex:none;" }, "时间回放："));
    for (const ev of proj.timeline.slice(0, 12)) {
      tl.appendChild(el("span", { class: "pill", title: ev.detail || "" }, `${ev.createdAt.slice(11, 16)} · ${ev.title}`));
    }
    wrap.appendChild(tl);
  }

  const split = el("div", { class: "shell-split" });
  const leftGroup = renderTabGroup("left", proj, st, () => renderStudioView(stage, proj, st));
  split.appendChild(leftGroup);

  if (st.splitOpen) {
    const divider = el("div", { class: "shell-divider", title: "拖动调整分栏宽度" });
    const rightGroup = renderTabGroup("right", proj, st, () => renderStudioView(stage, proj, st));
    let dragging = false;
    divider.addEventListener("pointerdown", (ev) => {
      dragging = true;
      divider.setPointerCapture(ev.pointerId);
    });
    divider.addEventListener("pointermove", (ev) => {
      if (!dragging) return;
      const rect = split.getBoundingClientRect();
      const ratio = Math.max(0.25, Math.min(0.75, (ev.clientX - rect.left) / rect.width));
      leftGroup.style.flex = `${ratio} 1 0`;
      rightGroup.style.flex = `${1 - ratio} 1 0`;
    });
    divider.addEventListener("pointerup", () => { dragging = false; });
    split.append(divider, rightGroup);
  }

  wrap.appendChild(split);
  stage.appendChild(wrap);
}

function renderTabGroup(
  pane: "left" | "right",
  proj: ResearchProject,
  st: AppState,
  refreshStudio: () => void,
): HTMLElement {
  const tabs = pane === "left" ? st.leftTabs : st.rightTabs;
  if (!tabs.length) {
    tabs.push({ id: "files", kind: "files", title: "文件" });
  }
  const activeId = pane === "left" ? st.activeLeftTab : st.activeRightTab;
  const activeTab = tabs.find((t) => t.id === activeId) || tabs[0];
  if (pane === "left") st.activeLeftTab = activeTab.id;
  else st.activeRightTab = activeTab.id;

  const group = el("section", { class: "shell-group" });
  const bar = el("div", { class: "shell-tabbar" });
  const tabList = el("div", { class: "shell-tabs", role: "tablist" });

  for (const t of tabs) {
    const isAct = t.id === activeTab.id;
    const wrapTab = el("div", { class: `shell-tab${isAct ? " active" : ""}` });
    const btn = el("button", { type: "button", class: "ghost-btn", role: "tab", "aria-selected": String(isAct), title: t.path || t.title, style: "min-height:36px;padding:0 6px;border:0;gap:5px;color:inherit;font-weight:inherit;background:transparent;" });
    const icoName = t.kind === "files" ? "folder" : t.kind === "table" || t.kind === "matrix" ? "table" : t.kind === "chart" ? "chart" : t.kind === "media" ? "image" : t.kind === "notebook" ? "prompt" : "document";
    btn.append(icon(icoName, 13.5), el("span", { class: "shell-tab-lbl" }, t.title));
    btn.addEventListener("click", () => {
      if (pane === "left") st.activeLeftTab = t.id;
      else st.activeRightTab = t.id;
      refreshStudio();
    });
    wrapTab.appendChild(btn);
    if (tabs.length > 1) {
      const x = el("button", { type: "button", class: "shell-tab-x", title: "关闭标签" }, "×");
      x.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const arr = pane === "left" ? st.leftTabs : st.rightTabs;
        const idx = arr.findIndex((item) => item.id === t.id);
        if (idx >= 0) arr.splice(idx, 1);
        if ((pane === "left" ? st.activeLeftTab : st.activeRightTab) === t.id) {
          const next = arr[Math.max(0, idx - 1)]?.id || "";
          if (pane === "left") st.activeLeftTab = next;
          else st.activeRightTab = next;
        }
        refreshStudio();
      });
      wrapTab.appendChild(x);
    }
    tabList.appendChild(wrapTab);
  }

  const paneActs = el("div", { class: "shell-pane-actions" });
  const addBtn = el("button", { type: "button", class: "icon-button", title: "打开新视图" });
  addBtn.appendChild(icon("plus", 14));
  addBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    showAddViewMenu(addBtn, pane, st, refreshStudio);
  });
  paneActs.appendChild(addBtn);

  if (pane === "left" && !st.splitOpen) {
    const spBtn = el("button", { type: "button", class: "icon-button", title: "在右侧拆分视图" });
    spBtn.appendChild(icon("layout", 14));
    spBtn.addEventListener("click", () => {
      st.splitOpen = true;
      if (!st.rightTabs.length) {
        st.rightTabs.push({ id: "manuscript", kind: "manuscript", title: "终稿写作" });
        st.activeRightTab = "manuscript";
      }
      refreshStudio();
    });
    paneActs.appendChild(spBtn);
  }
  bar.append(tabList, paneActs);

  const body = el("div", { class: "shell-pane-body" });
  renderTabContent(body, activeTab, proj, st, pane);
  group.append(bar, body);
  return group;
}

function showAddViewMenu(anchor: HTMLElement, pane: "left" | "right", st: AppState, refreshStudio: () => void): void {
  const root = document.getElementById("popover-root")!;
  root.textContent = "";
  const backdrop = el("div", { class: "pop-backdrop" });
  const pop = el("div", { class: "nav-tools-pop", style: "width:210px;" });
  const rect = anchor.getBoundingClientRect();
  pop.style.top = `${Math.min(window.innerHeight - 310, rect.bottom + 4)}px`;
  pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 220, rect.left - 80))}px`;

  const items: Array<{ tab: StudioTab; desc: string }> = [
    { tab: { id: "files", kind: "files", title: L("文件", "Files") }, desc: L("浏览项目文件夹", "Browse files") },
    { tab: { id: "library", kind: "library", title: L("Zotero 文库", "Zotero Library") }, desc: L("分类直查与直引", "Collections & cite") },
    { tab: { id: "notebook", kind: "notebook", title: L("笔记本与终端", "Notebook & Shell") }, desc: "JS / R / Python" },
    { tab: { id: "manuscript", kind: "manuscript", title: L("终稿写作", "Manuscript") }, desc: L("CSL 引用与 3s 同步", "CSL & 3s sync") },
    { tab: { id: "docx", kind: "docx", title: L("DOCX 修订审阅", "DOCX Review") }, desc: L("Word 修订与批注", "Track changes") },
    { tab: { id: "table", kind: "table", title: L("数据表格与 Diff", "Table & Diff") }, desc: L("CSV/TSV 统计与编辑", "CSV stats & diff") },
    { tab: { id: "chart", kind: "chart", title: L("交互图表", "Charts") }, desc: L("SVG 选区绑定", "Interactive SVG") },
    { tab: { id: "matrix", kind: "matrix", title: L("对比矩阵", "Matrix") }, desc: L("文献提取表格", "Paper extraction") },
  ];
  pop.appendChild(el("div", { class: "pop-label" }, L("添加到当前窗格", "Open View in Pane")));
  for (const it of items) {
    const b = el("button", { type: "button", class: "pop-item" });
    b.append(el("strong", { style: "font-size:12.5px;" }, it.tab.title), el("span", { style: "margin-left:auto;font-size:11px;color:var(--color-meta);" }, it.desc));
    b.addEventListener("click", () => {
      root.textContent = "";
      st.openTab(it.tab, pane);
      refreshStudio();
    });
    pop.appendChild(b);
  }
  backdrop.addEventListener("click", () => { root.textContent = ""; });
  root.append(backdrop, pop);
}

function renderTabContent(body: HTMLElement, tab: StudioTab, proj: ResearchProject, st: AppState, pane: "left" | "right"): void {
  switch (tab.kind) {
    case "files": renderFilesTool(body, proj, st, pane); break;
    case "library": renderZoteroLibraryView(body, proj, st); break;
    case "file": renderFileEditorTab(body, proj, st, tab.path || ""); break;
    case "html": renderHtmlPreviewTab(body, proj, st, tab.path || ""); break;
    case "pdf": renderPdfPreviewTab(body, proj, st, tab.path || ""); break;
    case "table": renderTableTab(body, proj, st, tab.path); break;
    case "chart": renderChartTab(body, proj, st); break;
    case "notebook": renderNotebookTab(body, proj, st); break;
    case "manuscript": renderManuscriptTab(body, proj, st); break;
    case "docx": renderDocxTab(body, proj, st, tab.path); break;
    case "media": renderMediaTab(body, proj, st, tab.path); break;
    case "matrix": renderMatrixTab(body, proj, st); break;
  }
}

// ---------- 1. Files Explorer (exact 08_rich_studio.png) ----------
function renderFilesTool(body: HTMLElement, proj: ResearchProject, st: AppState, pane: "left" | "right"): void {
  const plugin = getPlugin();
  body.textContent = "";

  const bar = el("div", { class: "tool-bar" });
  const search = el("div", { class: "tool-search" });
  const inp = el("input", { type: "search", placeholder: L("查找文件…", "Find files…") }) as HTMLInputElement;
  inp.value = fileQuery;
  search.append(icon("search", 13.5), inp);

  const newBtn = el("button", { type: "button", class: "small-button primary" }, L("+ 新建", "+ New"));
  newBtn.addEventListener("click", async () => {
    const res = await modalForm({
      title: L("新建项目文件", "New Project File"),
      fields: [
        { key: "path", label: L("相对文件路径", "Relative File Path"), placeholder: L("例如：notes/review.md 或 analysis/stats.R 或 data/cohort.csv", "e.g., notes/review.md or analysis/stats.R"), required: true },
        { key: "content", label: L("初始内容（可选）", "Initial Content (optional)"), type: "textarea", placeholder: "" },
      ],
      submitLabel: L("创建并打开", "Create & Open"),
    });
    if (!res) return;
    try {
      await plugin?.store?.writeProjectTextFile?.(proj.id, res.path.trim(), res.content, { summary: L("新建文件", "New file") });
      st.openFileInStudio(res.path.trim(), pane);
      st.toast(L(`已创建 ${res.path.trim()}`, `Created ${res.path.trim()}`));
      await st.reload();
    } catch (err) {
      st.showError(L(`创建文件失败：${err}`, `Failed to create file: ${err}`));
    }
  });

  const importBtn = el("button", { type: "button", class: "small-button", title: L("从电脑导入 CSV/DOCX/PDF/图片/代码到当前项目", "Import CSV/DOCX/PDF/images/scripts from disk") }, L("导入文件", "Import File"));
  importBtn.addEventListener("click", async () => {
    const src = await plugin?.actions?.pickFile?.(L("选择要导入到项目的本地文件", "Select Local File to Import"));
    if (!src) return;
    try {
      const rel = await plugin?.store?.importExternalFile?.(proj.id, src);
      st.toast(L(`已导入文件：${rel}`, `Imported: ${rel}`));
      st.openFileInStudio(rel, pane);
      await st.reload();
    } catch (err) {
      st.showError(L(`导入文件失败：${err}`, `Import failed: ${err}`));
    }
  });

  const sampleBtn = el("button", { type: "button", class: "small-button", title: L("一键写入 12 个示例文件（CSV v1/v2、R/Py/JS、SVG、带修订 DOCX、bib、笔记）", "Write 12 sample research files") }, L("加载完整示例包", "Sample Pack"));
  sampleBtn.addEventListener("click", async () => {
    try {
      const res = await plugin?.store?.populateSampleResearchPack?.(proj.id, false);
      st.toast(`已加载示例包：新建 ${res?.created?.length ?? 0} 个文件，跳过 ${res?.skipped?.length ?? 0} 个已有文件。`);
      await st.reload();
    } catch (err) {
      st.showError(`加载示例包失败：${err}`);
    }
  });

  const refreshBtn = el("button", { type: "button", class: "icon-button", title: "重新读取文件夹" });
  refreshBtn.appendChild(icon("refresh", 14));
  refreshBtn.addEventListener("click", () => void st.reload());

  bar.append(search, newBtn, importBtn, sampleBtn, refreshBtn);
  body.appendChild(bar);

  const filters = el("div", { class: "files-filters" });
  const cats: FileCategory[] = ["all", "data", "code", "results", "manuscript", "notes", "references"];
  const list = el("ul", { class: "files-list" });

  const drawList = () => {
    filters.textContent = "";
    for (const c of cats) {
      const cnt = c === "all"
        ? st.files.length
        : c === "references"
          ? st.papers.length + st.files.filter((f) => classifyCategory(f, proj.manuscript.trackedPath) === "references").length
          : st.files.filter((f) => classifyCategory(f, proj.manuscript.trackedPath) === c).length;
      const chip = el("button", { type: "button", class: `files-filter${st.filesFilter === c ? " on" : ""}` }, `${categoryLabel(c)} ${cnt}`);
      chip.addEventListener("click", () => { st.filesFilter = c; drawList(); });
      filters.appendChild(chip);
    }

    list.textContent = "";
    const q = fileQuery.trim().toLowerCase();
    const matched = st.files.filter((f) => {
      if (st.filesFilter !== "all" && classifyCategory(f, proj.manuscript.trackedPath) !== st.filesFilter) return false;
      return !q || f.path.toLowerCase().includes(q);
    });
    if (!matched.length) {
      list.appendChild(el("li", { class: "empty-state", style: "padding:24px;" }, "没有符合条件的文件。可点击上方「+ 新建」、「导入文件」或「加载完整示例包」。"));
      return;
    }
    for (const f of matched) {
      const li = el("li", { class: "file-row-wrap" });
      const btn = el("button", { type: "button", class: "files-row", title: f.path });
      const ico = f.kind === "table" ? "table" : f.kind === "image" ? "image" : f.kind === "code" ? "code" : "file";
      btn.append(
        icon(ico, 14.5),
        el("span", { class: "files-name" }, f.path),
        el("span", { class: "pill" }, fileKindLabel(f.kind)),
        el("span", { class: "files-meta" }, formatBytes(f.bytes)),
      );
      btn.addEventListener("click", () => {
        st.openFileInStudio(f.path, pane === "left" && st.splitOpen ? "right" : pane);
        st.render();
      });
      const acts = el("div", { class: "file-row-acts" });
      const bCp = el("button", { type: "button", class: "icon-button", title: "复制相对路径" });
      bCp.appendChild(icon("copy", 12.5));
      bCp.addEventListener("click", (ev) => { ev.stopPropagation(); copyText(f.path); st.toast(`已复制路径：${f.path}`); });
      const bRen = el("button", { type: "button", class: "icon-button", title: "重命名/移动文件" });
      bRen.appendChild(icon("document", 12.5));
      bRen.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const next = await modalPrompt("重命名文件", "新的相对路径", f.path);
        if (!next || next === f.path) return;
        try {
          await plugin?.store?.renameProjectFile?.(proj.id, f.path, next);
          st.toast(`已重命名为 ${next}`);
          await st.reload();
        } catch (err) {
          st.showError(`重命名失败：${err}`);
        }
      });
      const bDel = el("button", { type: "button", class: "icon-button", title: "删除文件" });
      bDel.appendChild(icon("trash", 12.5));
      bDel.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const ok = await modalConfirm({ title: "删除文件", message: `确定删除项目文件「${f.path}」吗？此操作无法撤销。`, confirmLabel: "删除", danger: true });
        if (!ok) return;
        try {
          await plugin?.store?.deleteProjectFile?.(proj.id, f.path);
          st.toast(`已删除 ${f.path}`);
          await st.reload();
        } catch (err) {
          st.showError(`删除失败：${err}`);
        }
      });
      acts.append(bCp, bRen, bDel);
      li.append(btn, acts);
      list.appendChild(li);
    }
  };

  inp.addEventListener("input", () => { fileQuery = inp.value; drawList(); });
  drawList();
  body.append(filters, list);
}

// ---------- 2. File Editor (fixes hidden="" Markdown preview bug!) ----------
function renderFileEditorTab(body: HTMLElement, proj: ResearchProject, st: AppState, relPath: string): void {
  const plugin = getPlugin();
  body.textContent = "";
  const isMd = /\.(md|rmd|qmd)$/i.test(relPath);
  const modeKey = `${proj.id}:${relPath}`;
  let mode = mdModeByTab.get(modeKey) || (isMd ? "split" : "edit");
  let baseContent = "";

  const bar = el("div", { class: "pane-toolbar" });
  const lead = el("div", { class: "lead" });
  lead.append(el("strong", { class: "mono", style: "font-size:12px;" }, relPath));
  bar.appendChild(lead);

  const histSel = el("select", { style: "max-width:160px;padding:3px 6px;font-size:11.5px;" }) as HTMLSelectElement;
  const history = proj.documentHistory[relPath] || [];
  histSel.appendChild(el("option", { value: "" }, `历史版本（${history.length}）`));
  for (const rev of history) {
    histSel.appendChild(el("option", { value: rev.id }, `${rev.createdAt.slice(5, 16).replace("T", " ")} · ${rev.summary.slice(0, 14)}`));
  }

  const ta = el("textarea", { class: "code-editor" }) as HTMLTextAreaElement;
  st.registerEditor(ta, relPath, proj.id);
  const preview = el("div", { class: "ms-preview" });
  const splitBox = el("div", { class: `editor-split${mode === "split" && isMd ? "" : " single"}` });

  const applyMode = () => {
    mdModeByTab.set(modeKey, mode);
    splitBox.className = `editor-split${mode === "split" && isMd ? "" : " single"}`;
    ta.hidden = mode === "read";
    preview.hidden = !(isMd && (mode === "read" || mode === "split"));
    if (!preview.hidden) renderSafeMarkdown(preview, ta.value);
  };

  if (isMd) {
    const seg = el("div", { class: "seg-group" });
    for (const [v, l] of [["read", "阅读"], ["split", "分栏"], ["edit", "编辑"]] as const) {
      const b = el("button", { type: "button", class: `seg-btn${mode === v ? " active" : ""}` }, l);
      b.addEventListener("click", () => {
        mode = v;
        seg.querySelectorAll(".seg-btn").forEach((n, idx) => n.classList.toggle("active", ["read", "split", "edit"][idx] === v));
        applyMode();
      });
      seg.appendChild(b);
    }
    bar.appendChild(seg);
  }

  const bCite = el("button", { type: "button", class: "small-button" }, "引用");
  bCite.addEventListener("click", () => st.openCiteModal(ta, proj));

  const bLib = el("button", { type: "button", class: "small-button", title: "在右侧拆分打开 Zotero 文库以便直接引用" }, "分栏文库");
  bLib.addEventListener("click", () => {
    st.openTab({ id: "library", kind: "library", title: "Zotero 文库" }, "right");
    st.render();
  });

  const bTrack = el("button", { type: "button", class: "small-button" }, "设为终稿");
  bTrack.addEventListener("click", async () => {
    await plugin?.store?.setTrackedManuscript?.(proj.id, relPath);
    st.toast(`已设为终稿追踪：${relPath}`);
    await st.reload({ soft: true });
  });

  const bSave = el("button", { type: "button", class: "small-button primary" }, "保存");
  bSave.addEventListener("click", async () => {
    try {
      const res = await plugin?.store?.writeProjectTextFile?.(proj.id, relPath, ta.value, {
        author: "user",
        summary: "在工作台保存",
        baseContent,
      });
      if (res?.conflict) {
        const force = await modalConfirm({
          title: "检测到磁盘重叠冲突",
          message: "磁盘文件已被外部修改，且修改位置与当前草稿重叠。\n是否用当前草稿覆盖磁盘文件？",
          confirmLabel: "强制覆盖",
          danger: true,
        });
        if (!force) return;
        await plugin.store.writeProjectTextFile(proj.id, relPath, ta.value, { author: "user", summary: "解决冲突并覆盖保存" });
        baseContent = ta.value;
        st.toast("已覆盖保存。");
        return;
      }
      baseContent = res.mergedContent;
      ta.value = res.mergedContent;
      if (!preview.hidden) renderSafeMarkdown(preview, ta.value);
      st.toast(`已保存 · SHA-256: ${res.sha256.slice(0, 10)}`);
      await st.reload({ soft: true });
    } catch (err) {
      st.showError(`保存失败：${err}`);
    }
  });

  histSel.addEventListener("change", async () => {
    if (!histSel.value) return;
    const ok = await modalConfirm({ title: "恢复历史版本", message: "确定将文件恢复到所选历史版本吗？", confirmLabel: "恢复" });
    if (!ok) { histSel.value = ""; return; }
    try {
      const restored = await plugin?.store?.revertProjectDocument?.(proj.id, relPath, histSel.value);
      ta.value = restored;
      baseContent = restored;
      if (!preview.hidden) renderSafeMarkdown(preview, restored);
      st.toast("已恢复至历史版本。");
      await st.reload({ soft: true });
    } catch (err) {
      st.showError(`恢复失败：${err}`);
    }
  });

  const isScript = /\.(r|py|js)$/i.test(relPath);
  const scriptLang: "r" | "python" | "js" | null = /\.r$/i.test(relPath)
    ? "r"
    : /\.py$/i.test(relPath)
      ? "python"
      : /\.js$/i.test(relPath)
        ? "js"
        : null;

  const runPanel = el("div", { class: "script-run-drawer", hidden: true });

  const renderRunPanelContent = (res: any) => {
    if (!scriptLang || !res) {
      runPanel.hidden = true;
      return;
    }
    runPanel.hidden = false;
    runPanel.textContent = "";
    const rHead = el("div", { class: "row", style: "justify-content:space-between;gap:6px;" });
    rHead.append(
      el("span", { class: `pill ${res.exitCode === 0 ? "pill-ok" : "pill-err"}` }, L(`退出码 ${res.exitCode} · ${res.durationMs || 0} ms`, `Exit ${res.exitCode} · ${res.durationMs || 0} ms`)),
      el("span", { style: "font-size:11.5px;color:var(--color-meta);margin-right:auto;" },
        L(`捕获图表 ${res.plots?.length || 0} 张 · 生成文件 ${res.outputFiles?.length || 0} 个 · 变量 ${Object.keys(res.variables || {}).length} 个`,
          `Plots ${res.plots?.length || 0} · Files ${res.outputFiles?.length || 0} · Vars ${Object.keys(res.variables || {}).length}`),
      ),
    );
    const bAskAi = el("button", { type: "button", class: "small-button verified-btn" }, L("✨ AI 解读本次结果", "✨ Ask AI to Interpret"));
    bAskAi.addEventListener("click", () => {
      const detail = [
        `Script: ${relPath} (${scriptLang.toUpperCase()}, exit=${res.exitCode}, ${res.durationMs || 0}ms)`,
        res.plots?.length ? `Generated plots: ${res.plots.join(", ")}` : "",
        res.outputFiles?.length ? `Generated files/tables: ${res.outputFiles.join(", ")}` : "",
        Object.keys(res.variables || {}).length ? `Variables: ${JSON.stringify(res.variables)}` : "",
        `STDOUT:\n${(res.stdout || "(empty)").slice(0, 1800)}`,
        res.stderr ? `STDERR:\n${res.stderr.slice(0, 600)}` : "",
      ].filter(Boolean).join("\n");
      st.pinAnalysisContext(
        { kind: "run", title: `${relPath.split("/").pop() || relPath} ${L("结果", "Run")}`, filePath: relPath, detail },
        {
          openAgent: true,
          prefillPrompt: L(
            `请解读脚本 ${relPath} 的执行结果、统计量含义以及生成的图表/数据文件，并指出需要注意的局限性或下一步分析建议：`,
            `Interpret the execution output, statistics, and generated plots/tables from ${relPath}, and suggest next checks:`,
          ),
        },
      );
    });
    const bHideOut = el("button", { type: "button", class: "icon-button", title: L("收起输出", "Hide Output") }, "×");
    bHideOut.addEventListener("click", () => {
      scriptRunCache.delete(modeKey);
      runPanel.hidden = true;
    });
    rHead.append(bAskAi, bHideOut);
    runPanel.appendChild(rHead);

    // Generated Plots preview cards
    if (res.plots?.length) {
      const pRow = el("div", { class: "row", style: "gap:8px;" });
      for (const pl of res.plots) {
        const card = el("div", { class: "nb-plot-thumb", style: "cursor:pointer;display:flex;flex-direction:column;gap:4px;" });
        const img = el("img", { alt: pl, style: "max-height:110px;border-radius:5px;" }) as HTMLImageElement;
        void plugin?.store?.readProjectBinaryFile?.(proj.id, pl).then(({ bytes }: { bytes: Uint8Array }) => {
          const ext = pl.split(".").pop()?.toLowerCase();
          const mime = ext === "svg" ? "image/svg+xml" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "image/png";
          const cp = new Uint8Array(bytes.byteLength);
          cp.set(bytes);
          img.src = URL.createObjectURL(new Blob([cp], { type: mime }));
        }).catch(() => {});
        const acts = el("div", { class: "row", style: "gap:4px;justify-content:space-between;" });
        const bOpenPl = el("button", { type: "button", class: "small-button" }, L("放大/框选", "Inspect"));
        bOpenPl.addEventListener("click", () => { st.openFileInStudio(pl, "right"); st.render(); });
        const bAiPl = el("button", { type: "button", class: "small-button verified-btn" }, L("✨ AI 看图", "✨ AI"));
        bAiPl.addEventListener("click", () => {
          st.pinAnalysisContext(
            { kind: "figure", title: pl.split("/").pop() || pl, filePath: pl, detail: `Plot generated by ${relPath}\nVariables: ${JSON.stringify(res.variables || {})}\nStdout:\n${(res.stdout || "").slice(0, 1200)}` },
            { openAgent: true, prefillPrompt: L(`请解读脚本 ${relPath} 生成的结果图 ${pl}（说明横纵轴、组间差异与关键结论）：`, `Explain figure ${pl} generated by ${relPath}:`) },
          );
        });
        acts.append(bOpenPl, bAiPl);
        card.append(img, el("span", { class: "mono", style: "font-size:10.5px;" }, pl), acts);
        pRow.appendChild(card);
      }
      runPanel.appendChild(pRow);
    }

    // Generated Result Tables / HTML / Reports
    if (res.outputFiles?.length) {
      const fRow = el("div", { class: "row", style: "gap:6px;" });
      fRow.appendChild(el("span", { style: "font-size:11.5px;font-weight:600;color:var(--color-muted);" }, L("新生成结果表/文件：", "Output Files:")));
      for (const ofp of res.outputFiles) {
        const chip = el("span", { class: "output-file-chip" });
        chip.appendChild(el("span", { class: "mono" }, ofp));
        const bView = el("button", { type: "button", class: "small-button primary" }, L("在分栏查看", "Open"));
        bView.addEventListener("click", () => { st.openFileInStudio(ofp, "right"); st.render(); });
        chip.appendChild(bView);
        fRow.appendChild(chip);
      }
      runPanel.appendChild(fRow);
    }

    // Captured Variables
    const varEntries = Object.entries(res.variables || {});
    if (varEntries.length) {
      const vRow = el("div", { class: "row", style: "gap:4px;" });
      for (const [k, v] of varEntries.slice(0, 14)) {
        vRow.appendChild(el("span", { class: "pill pill-accent mono", title: `${k} = ${v}` }, `${k}: ${String(v).slice(0, 36)}`));
      }
      runPanel.appendChild(vRow);
    }

    runPanel.appendChild(el("pre", { class: "console-out", style: "max-height:180px;" },
      `${res.stdout || L("（无标准输出）", "(no stdout)")}${res.stderr ? `\n\nSTDERR:\n${res.stderr}` : ""}`,
    ));
  };

  const executeOpenedScript = async (btnRun?: HTMLButtonElement) => {
    if (!scriptLang) return;
    if (btnRun) {
      btnRun.disabled = true;
      btnRun.textContent = L("运行中…", "Running…");
    }
    runPanel.hidden = false;
    runPanel.textContent = "";
    runPanel.appendChild(el("div", { style: "font-size:12px;color:var(--color-meta);" }, L(`正在执行 ${relPath} [${scriptLang.toUpperCase()}]…`, `Running ${relPath} [${scriptLang.toUpperCase()}]…`)));
    try {
      await plugin?.store?.writeProjectTextFile?.(proj.id, relPath, ta.value, { author: "user", summary: L("运行前自动保存脚本", "Auto-save before run") });
      baseContent = ta.value;
      const res = scriptLang === "js"
        ? await plugin.workers.runJs(ta.value, proj.id, st.papers)
        : await plugin.workers.runKernel(scriptLang, ta.value, proj.id);
      scriptRunCache.set(modeKey, res);
      await plugin.store.recordRun(proj.id, { kind: scriptLang, codeOrCmd: `# ${relPath}\n${ta.value.slice(0, 240)}`, ...res });
      renderRunPanelContent(res);
      await st.reload({ soft: true });
    } catch (err) {
      runPanel.textContent = L(`执行失败：${err}`, `Execution failed: ${err}`);
    } finally {
      if (btnRun) {
        btnRun.disabled = false;
        btnRun.textContent = L("▶ 运行脚本", "▶ Run Script");
      }
    }
  };
  if (scriptRunCache.has(modeKey)) {
    renderRunPanelContent(scriptRunCache.get(modeKey));
  }

  if (isScript && scriptLang) {
    const bRunScript = el("button", { type: "button", class: "small-button verified-btn", title: L("自动保存并直接运行此脚本，捕获控制台输出、变量、图表与新生成的 CSV 结果表 (Ctrl+Enter)", "Save & run script directly, capturing stdout, plots, and output tables (Ctrl+Enter)") }, L("▶ 运行脚本", "▶ Run Script"));
    bRunScript.addEventListener("click", () => void executeOpenedScript(bRunScript));
    const bToNb = el("button", { type: "button", class: "small-button", title: L("发送到交互笔记本分步调试", "Send to Notebook") }, L("送入笔记本", "To Notebook"));
    bToNb.addEventListener("click", () => {
      window.dispatchEvent(new CustomEvent("rho:send-to-notebook", { detail: { lang: scriptLang, code: ta.value } }));
    });
    bar.append(bRunScript, bToNb);
    ta.addEventListener("keydown", (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        ev.preventDefault();
        void executeOpenedScript(bRunScript);
      }
    });
  }

  bar.append(histSel, bCite, bLib, bTrack, bSave);
  const fmtBar = isMd
    ? buildMarkdownFormattingBar(ta, () => { if (!preview.hidden) renderSafeMarkdown(preview, ta.value); })
    : null;
  ta.addEventListener("input", () => { if (!preview.hidden) renderSafeMarkdown(preview, ta.value); });
  splitBox.append(ta, preview);
  if (fmtBar) body.append(bar, fmtBar, splitBox, runPanel);
  else body.append(bar, splitBox, runPanel);
  applyMode();

  void plugin?.store?.readProjectTextFile?.(proj.id, relPath).then(({ content }: { content: string }) => {
    ta.value = content;
    baseContent = content;
    if (!preview.hidden) renderSafeMarkdown(preview, content);
  }).catch((err: any) => {
    ta.value = `无法读取文件：${err}`;
  });
}

// ---------- 3. CSV / TSV Table + Diff + Built-in Stats ----------
export function renderTableTab(body: HTMLElement, proj: ResearchProject, st: AppState, forcedPath?: string): void {
  const plugin = getPlugin();
  body.textContent = "";
  const csvFiles = st.files.filter((f) => f.kind === "table");
  if (forcedPath) st.activeTablePath = forcedPath;
  if (!st.activeTablePath && csvFiles.length) st.activeTablePath = csvFiles[0].path;

  const bar = el("div", { class: "pane-toolbar" });
  const sel = el("select", { style: "max-width:200px;padding:3px 6px;" }) as HTMLSelectElement;
  if (!csvFiles.length) sel.appendChild(el("option", { value: "" }, "暂无 CSV/TSV 文件"));
  else for (const f of csvFiles) {
    const o = el("option", { value: f.path }, f.path);
    if (f.path === st.activeTablePath) o.selected = true;
    sel.appendChild(o);
  }
  sel.addEventListener("change", () => { st.activeTablePath = sel.value || null; tablePage = 0; renderTableTab(body, proj, st); });

  const diffSel = el("select", { style: "max-width:170px;padding:3px 6px;" }) as HTMLSelectElement;
  diffSel.appendChild(el("option", { value: "" }, "对比表格（Diff）…"));
  for (const f of csvFiles) {
    const o = el("option", { value: f.path }, `对比：${f.path}`);
    if (f.path === st.diffTablePath) o.selected = true;
    diffSel.appendChild(o);
  }
  diffSel.addEventListener("change", () => { st.diffTablePath = diffSel.value || null; renderTableTab(body, proj, st); });

  const filterIn = el("input", { type: "search", placeholder: "筛选行…", style: "width:140px;padding:3px 8px;" }) as HTMLInputElement;
  filterIn.value = tableFilter;

  const bSample = el("button", { type: "button", class: "small-button" }, "加载示例 v1/v2");
  bSample.addEventListener("click", async () => {
    await plugin?.store?.populateSampleResearchPack?.(proj.id, false);
    st.activeTablePath = "data/sample_cohort_v2.csv";
    st.diffTablePath = "data/sample_cohort_v1.csv";
    st.toast("已加载示例队列 v1 与 v2，已自动开启 Diff 对比！");
    await st.reload();
  });

  const bEdit = el("button", { type: "button", class: `small-button${tableEditMode ? " primary" : ""}` }, tableEditMode ? "退出编辑" : "编辑单元格");
  bEdit.addEventListener("click", () => { tableEditMode = !tableEditMode; renderTableTab(body, proj, st); });

  bar.append(sel, diffSel, filterIn, bEdit, bSample);
  body.appendChild(bar);

  const stage = el("div", { class: "col", style: "flex:1;min-height:0;overflow:auto;padding:10px 12px;" });
  body.appendChild(stage);

  if (!st.activeTablePath) {
    stage.appendChild(el("div", { class: "empty-state" }, "暂无 CSV/TSV 数据表，请点击「加载示例 v1/v2」或在对比矩阵保存 matrix.csv。"));
    return;
  }

  void (async () => {
    try {
      const { content } = await plugin.store.readProjectTextFile(proj.id, st.activeTablePath!);
      const tbl = parseDelimitedTable(content);
      tableCache.set(`${proj.id}:${st.activeTablePath}`, tbl);

      const drawRows = () => {
        stage.textContent = "";
        if (st.diffTablePath && st.diffTablePath !== st.activeTablePath) {
          void plugin.store.readProjectTextFile(proj.id, st.diffTablePath).then(({ content: other }: { content: string }) => {
            const diff = diffTables(parseDelimitedTable(other), tbl, 0);
            const dc = el("div", { class: "surface-card col", style: "padding:10px 12px;margin-bottom:8px;" });
            const dTop = el("div", { class: "row", style: "justify-content:space-between;gap:6px;" });
            dTop.appendChild(el("strong", { style: "font-size:12.5px;" }, `表格 Diff（${st.diffTablePath} → ${st.activeTablePath}）：新增 ${diff.addedRows.length} 行 · 删除 ${diff.removedRows.length} 行 · 修改 ${diff.changedCells.length} 处 · 未变 ${diff.unchangedRowCount} 行`));
            const bAiDiff = el("button", { type: "button", class: "small-button verified-btn" }, L("✨ AI 解读差异", "✨ Ask AI about Diff"));
            bAiDiff.addEventListener("click", () => {
              const summary = [
                `Diff ${st.diffTablePath} -> ${st.activeTablePath}`,
                `Added rows: ${diff.addedRows.length}, Removed rows: ${diff.removedRows.length}, Changed cells: ${diff.changedCells.length}`,
                ...diff.changedCells.slice(0, 20).map((c) => `- ${c.rowKey}.${c.column}: ${c.before} -> ${c.after}`),
              ].join("\n");
              st.pinAnalysisContext(
                { kind: "table", title: `Diff: ${st.activeTablePath}`, filePath: st.activeTablePath || undefined, detail: summary },
                { openAgent: true, prefillPrompt: L("请分析两版数据表的具体改动（哪些患者/指标变化最大、是否影响主要统计结论）：", "Analyze these table differences and assess their impact on study conclusions:") },
              );
            });
            dTop.appendChild(bAiDiff);
            dc.appendChild(dTop);
            if (diff.addedColumns.length || diff.removedColumns.length) {
              dc.appendChild(el("div", { style: "font-size:11.5px;color:var(--color-muted);" }, `列变化：+${diff.addedColumns.join(", ") || "无"} / -${diff.removedColumns.join(", ") || "无"}`));
            }
            if (diff.changedCells.length) {
              const dtWrap = el("div", { class: "data-table-wrap", style: "max-height:190px;border:1px solid var(--color-divider);border-radius:7px;" });
              const dt = el("table", { class: "data-table" });
              const dHead = el("thead");
              const dHtr = el("tr");
              for (const h of ["行键", "列名", "修改前", "修改后"]) dHtr.appendChild(el("th", {}, h));
              dHead.appendChild(dHtr);
              dt.appendChild(dHead);
              const db = el("tbody");
              for (const ch of diff.changedCells.slice(0, 60)) {
                const tr = el("tr");
                tr.append(
                  el("td", { class: "mono" }, ch.rowKey),
                  el("td", {}, ch.column),
                  el("td", { class: "diff-del mono" }, ch.before),
                  el("td", { class: "diff-add mono" }, ch.after),
                );
                db.appendChild(tr);
              }
              dt.appendChild(db);
              dtWrap.appendChild(dt);
              dc.appendChild(dtWrap);
            }
            if (diff.addedRows.length) {
              const ar = el("div", { class: "row", style: "font-size:11.5px;gap:4px;" });
              for (const r of diff.addedRows.slice(0, 12)) ar.appendChild(el("span", { class: "pill pill-ok mono" }, `+ ${r.key || r.values[0] || "?"}`));
              dc.appendChild(ar);
            }
            if (diff.removedRows.length) {
              const rr = el("div", { class: "row", style: "font-size:11.5px;gap:4px;" });
              for (const r of diff.removedRows.slice(0, 12)) rr.appendChild(el("span", { class: "pill pill-err mono" }, `- ${r.key || r.values[0] || "?"}`));
              dc.appendChild(rr);
            }
            stage.prepend(dc);
          });
        }

        const profiles = profileTable(tbl);
        const profCard = el("div", { class: "surface-card col", style: "padding:10px 12px;" });
        const pHead = el("div", { class: "row", style: "justify-content:space-between;" });
        pHead.appendChild(el("strong", { style: "font-size:12.5px;" }, `列统计画像（${tbl.rows.length} 行 × ${tbl.headers.length} 列）`));
        const pActs = el("div", { class: "row" });

        if (tableEditMode) {
          const bAddRow = el("button", { type: "button", class: "small-button" }, "+ 新增行");
          bAddRow.addEventListener("click", () => {
            tbl.rows.push(tbl.headers.map(() => ""));
            drawRows();
          });
          const bSaveCsv = el("button", { type: "button", class: "small-button verified-btn" }, "保存 CSV 改动");
          bSaveCsv.addEventListener("click", async () => {
            await plugin.store.writeProjectTextFile(proj.id, st.activeTablePath!, buildMatrixCSV(tbl.headers, tbl.rows), { summary: "表格视图内联编辑保存" });
            st.toast(`已保存改动到 ${st.activeTablePath}`);
            await st.reload({ soft: true });
          });
          pActs.append(bAddRow, bSaveCsv);
        }

        const bMd = el("button", { type: "button", class: "small-button" }, "复制 MD 表");
        bMd.addEventListener("click", () => { copyText(buildMatrixMarkdown(tbl.headers, tbl.rows.slice(0, 50))); st.toast("已复制前 50 行 Markdown 表格。"); });

        const bCor = el("button", { type: "button", class: "small-button" }, "相关性");
        bCor.addEventListener("click", () => {
          const cm = computeCorrelationMatrix(tbl);
          const txt = cm.columns.length < 2
            ? "至少需要 2 个数值列。"
            : cm.columns.map((c, i) => `${c}: ${cm.matrix[i].map((v, j) => `${cm.columns[j]}=${v}`).join(", ")}`).join("\n");
          void modalAlert("Pearson 相关性矩阵", txt);
        });

        const bStat = el("button", { type: "button", class: "small-button" }, "统计检验");
        bStat.addEventListener("click", async () => {
          const numCols = profiles.filter((p) => p.type === "number").map((p) => p.name);
          const opts = (numCols.length ? numCols : tbl.headers).map((c) => ({ value: c, label: c }));
          const res = await modalForm({
            title: "内置统计假设检验与回归（零依赖）",
            fields: [
              {
                key: "test", label: "检验方法", type: "select", defaultValue: "welch",
                options: [
                  { value: "welch", label: "Welch 双样本 t 检验（列 A vs 列 B）" },
                  { value: "mwu", label: "Mann-Whitney U 非参数检验（列 A vs 列 B）" },
                  { value: "lm", label: "一元线性回归（X=列 A → Y=列 B）" },
                  { value: "chi2", label: "2×2 卡方检验（按两个二分类列交叉统计）" },
                ],
              },
              { key: "a", label: "变量 A（或 X / 分组列）", type: "select", defaultValue: opts[0]?.value || "", options: tbl.headers.map((h) => ({ value: h, label: h })) },
              { key: "b", label: "变量 B（或 Y / 结局列）", type: "select", defaultValue: opts[1]?.value || opts[0]?.value || "", options: tbl.headers.map((h) => ({ value: h, label: h })) },
            ],
            submitLabel: "计算统计量",
          });
          if (!res) return;
          const ai = tbl.headers.indexOf(res.a), bi = tbl.headers.indexOf(res.b);
          try {
            if (res.test === "chi2") {
              const aVals = [...new Set(tbl.rows.map((r) => r[ai] ?? "").filter(Boolean))];
              const bVals = [...new Set(tbl.rows.map((r) => r[bi] ?? "").filter(Boolean))];
              if (aVals.length < 2 || bVals.length < 2) throw new Error("2×2 卡方检验要求两列各至少有 2 个分类取值。");
              const c00 = tbl.rows.filter((r) => r[ai] === aVals[0] && r[bi] === bVals[0]).length;
              const c01 = tbl.rows.filter((r) => r[ai] === aVals[0] && r[bi] === bVals[1]).length;
              const c10 = tbl.rows.filter((r) => r[ai] === aVals[1] && r[bi] === bVals[0]).length;
              const c11 = tbl.rows.filter((r) => r[ai] === aVals[1] && r[bi] === bVals[1]).length;
              const out = chiSquare2x2(c00, c01, c10, c11);
              void modalAlert(`2×2 卡方检验（${res.a} × ${res.b}）`, `交叉表：[[${c00}, ${c01}], [${c10}, ${c11}]]\n行类别：${aVals[0]} / ${aVals[1]} · 列类别：${bVals[0]} / ${bVals[1]}\n\n${JSON.stringify(out, null, 2)}`);
              return;
            }
            const av = tbl.rows.map((r) => Number(r[ai])).filter(Number.isFinite);
            const bv = tbl.rows.map((r) => Number(r[bi])).filter(Number.isFinite);
            if (res.test === "welch") {
              void modalAlert(`Welch t 检验：${res.a} vs ${res.b}`, JSON.stringify(welchTTest(av, bv), null, 2));
            } else if (res.test === "mwu") {
              void modalAlert(`Mann-Whitney U 检验：${res.a} vs ${res.b}`, JSON.stringify(mannWhitneyU(av, bv), null, 2));
            } else {
              const pairs = tbl.rows.map((r) => [Number(r[ai]), Number(r[bi])]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
              void modalAlert(`一元线性回归：${res.b} ~ ${res.a}`, JSON.stringify(linearRegression(pairs.map((p) => p[0]), pairs.map((p) => p[1])), null, 2));
            }
          } catch (err) {
            st.showError(`计算失败：${err}`);
          }
        });

        const bPlot = el("button", { type: "button", class: "small-button primary" }, L("去绘图", "Plot"));
        bPlot.addEventListener("click", () => { st.openTab({ id: "chart", kind: "chart", title: L("交互图表", "Charts") }); st.render(); });

        const bAiTable = el("button", { type: "button", class: "small-button verified-btn", title: L("将全表结构、统计画像与当前选中部分打包发给 AI 深度分析", "Send table schema, stats, and selection to AI") }, L("✨ AI 分析此表", "✨ AI Analyze Table"));
        bAiTable.addEventListener("click", () => {
          const detail = [
            `Table: ${st.activeTablePath} (${tbl.rows.length} rows x ${tbl.headers.length} cols)`,
            `Columns:\n${profiles.map((p) => p.type === "number" ? `- ${p.name} (numeric): mean=${p.mean}, sd=${p.sd}, median=${p.median}, range=[${p.min}, ${p.max}], missing=${p.missing}` : `- ${p.name} (categorical): unique=${p.unique}, missing=${p.missing}`).join("\n")}`,
            `Sample rows (first 5):\n${tbl.rows.slice(0, 5).map((r) => tbl.headers.map((h, i) => `${h}=${r[i] ?? ""}`).join(", ")).join("\n")}`,
          ].join("\n\n");
          st.pinAnalysisContext(
            { kind: "table", title: st.activeTablePath?.split("/").pop() || "Table", filePath: st.activeTablePath || undefined, detail },
            { openAgent: true, prefillPrompt: L(`请逐列解释数据表 ${st.activeTablePath} 的变量结构、分布特征、潜在异常值，并给出建议的统计检验方案：`, `Explain each column, distribution, potential outliers, and recommended statistical tests for ${st.activeTablePath}:`) },
          );
        });

        pActs.append(bMd, bCor, bStat, bPlot, bAiTable);
        pHead.appendChild(pActs);
        profCard.appendChild(pHead);
        profCard.appendChild(el("div", { style: "font-size:11px;color:var(--color-meta);" }, L("提示：点击任意列标签可高亮解剖该列分布，点击下方任意数据行可查看该条样本每一列对应的含义与队列偏离度。", "Tip: Click any column chip to inspect its distribution, or click any row below to inspect every cell vs the cohort.")));
        const pills = el("div", { class: "row" });
        for (const p of profiles) {
          const isFoc = focusedTableCol === p.name;
          const colBtn = el("button", {
            type: "button",
            class: `small-button ${isFoc ? "primary" : p.type === "number" ? "verified-btn" : ""}`,
            style: "font-size:11px;min-height:24px;padding:2px 8px;",
            title: L("点击解剖此列详情与极端值，并可一键送给 AI 解读", "Click to inspect this column and ask AI"),
          },
            p.type === "number" ? `${p.name}：${p.mean}±${p.sd}` : `${p.name}：${p.unique}类`,
          );
          colBtn.addEventListener("click", () => {
            focusedTableCol = focusedTableCol === p.name ? null : p.name;
            drawRows();
          });
          pills.appendChild(colBtn);
        }
        profCard.appendChild(pills);
        stage.appendChild(profCard);

        // Focused Column Anatomy Inspector Card
        if (focusedTableCol && tbl.headers.includes(focusedTableCol)) {
          const ci = tbl.headers.indexOf(focusedTableCol);
          const prof = profiles.find((x) => x.name === focusedTableCol);
          const colCard = el("div", { class: "inspector-card" });
          const cTop = el("div", { class: "row", style: "justify-content:space-between;gap:6px;" });
          cTop.appendChild(el("strong", { style: "font-size:12.5px;color:var(--color-accent-strong);" },
            L(`▥ 列解剖：「${focusedTableCol}」（第 ${ci + 1} 列 · ${prof?.type === "number" ? "数值变量" : "分类变量"}）`,
              `▥ Column Inspector: "${focusedTableCol}" (Col #${ci + 1} · ${prof?.type === "number" ? "Numeric" : "Categorical"})`),
          ));
          const cBtns = el("div", { class: "row", style: "gap:5px;" });
          let colSummaryText = "";
          const rawVals = tbl.rows.map((r, idx) => ({ idx, key: r[0] || `#${idx + 1}`, v: r[ci] ?? "" }));
          if (prof?.type === "number") {
            const nums = rawVals.map((x) => ({ ...x, n: Number(x.v) })).filter((x) => Number.isFinite(x.n)).sort((a, b) => a.n - b.n);
            const q = (frac: number) => nums.length ? nums[Math.min(nums.length - 1, Math.floor((nums.length - 1) * frac))].n : NaN;
            const q1 = q(0.25), q3 = q(0.75);
            const lowTop = nums.slice(0, 2).map((x) => `${x.key}=${x.n}`).join(", ");
            const highTop = nums.slice(-2).reverse().map((x) => `${x.key}=${x.n}`).join(", ");
            colSummaryText = `Column "${focusedTableCol}" (numeric, n=${nums.length}, missing=${prof.missing}): Mean=${prof.mean} ± SD=${prof.sd}, Median=${prof.median} (IQR ${q1}–${q3}), Min–Max=${prof.min}–${prof.max}. Lowest: ${lowTop}; Highest: ${highTop}.`;
            const kv = el("div", { class: "inspector-kv-grid" });
            for (const [k, v, sub] of [
              [L("均值 ± 标准差", "Mean ± SD"), `${prof.mean} ± ${prof.sd}`, L(`有效 ${nums.length} · 缺失 ${prof.missing}`, `Valid ${nums.length} · Missing ${prof.missing}`)],
              [L("中位数 (IQR)", "Median (IQR)"), `${prof.median} (${q1}–${q3})`, L(`范围 ${prof.min} ~ ${prof.max}`, `Range ${prof.min}–${prof.max}`)],
              [L("最小样本", "Lowest Samples"), lowTop || "—", L("按首列标识", "By row ID")],
              [L("最大样本", "Highest Samples"), highTop || "—", L("重点核查离群值", "Check outliers")],
            ]) {
              const cell = el("div", { class: "inspector-kv-cell" });
              cell.append(el("small", {}, k), el("strong", {}, v), el("small", {}, sub));
              kv.appendChild(cell);
            }
            colCard.append(cTop, kv);
          } else {
            const counts = new Map<string, number>();
            for (const x of rawVals) {
              const k = x.v.trim() || "(空)";
              counts.set(k, (counts.get(k) || 0) + 1);
            }
            const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
            colSummaryText = `Column "${focusedTableCol}" (categorical, unique=${counts.size}, missing=${prof?.missing ?? 0}): ` + sorted.slice(0, 8).map(([k, n]) => `${k}=${n} (${Math.round((n / Math.max(1, tbl.rows.length)) * 100)}%)`).join(", ");
            const kv = el("div", { class: "inspector-kv-grid" });
            for (const [val, cnt] of sorted.slice(0, 8)) {
              const pct = ((cnt / Math.max(1, tbl.rows.length)) * 100).toFixed(1);
              const cell = el("div", { class: "inspector-kv-cell" });
              cell.append(el("strong", {}, val), el("small", {}, `${cnt} / ${tbl.rows.length} (${pct}%)`));
              kv.appendChild(cell);
            }
            colCard.append(cTop, kv);
          }
          const bAiCol = el("button", { type: "button", class: "small-button verified-btn" }, L("✨ AI 解读此列", "✨ Ask AI about Column"));
          bAiCol.addEventListener("click", () => {
            st.pinAnalysisContext(
              { kind: "column", title: `${focusedTableCol} (${st.activeTablePath?.split("/").pop()})`, filePath: st.activeTablePath || undefined, detail: colSummaryText },
              { openAgent: true, prefillPrompt: L(`请解读数据表 ${st.activeTablePath} 中「${focusedTableCol}」列的临床/统计含义、分布偏态与极端样本：`, `Explain the distribution, outliers, and statistical meaning of column "${focusedTableCol}" in ${st.activeTablePath}:`) },
            );
          });
          const bClsCol = el("button", { type: "button", class: "icon-button" }, "×");
          bClsCol.addEventListener("click", () => { focusedTableCol = null; drawRows(); });
          cBtns.append(bAiCol, bClsCol);
          cTop.appendChild(cBtns);
          stage.appendChild(colCard);
        }

        // Focused Row & Cell Correspondence Inspector Card
        if (focusedTableRowIdx !== null && tbl.rows[focusedTableRowIdx]) {
          const rVals = tbl.rows[focusedTableRowIdx];
          const rowId = rVals[0] || `#${focusedTableRowIdx + 1}`;
          const rowCard = el("div", { class: "inspector-card" });
          const rTop = el("div", { class: "row", style: "justify-content:space-between;gap:6px;" });
          rTop.appendChild(el("strong", { style: "font-size:12.5px;color:var(--color-accent-strong);" },
            L(`▤ 单行逐列对应解读：第 ${focusedTableRowIdx + 1} 行（${rowId}）· 已绑定 AI 上下文 ${st.selectedDataRows.length} 行`,
              `▤ Row Correspondence: Row #${focusedTableRowIdx + 1} (${rowId}) · ${st.selectedDataRows.length} pinned`),
          ));
          const rBtns = el("div", { class: "row", style: "gap:5px;" });
          const bAiRow = el("button", { type: "button", class: "small-button verified-btn" }, L("✨ AI 解读所选行", "✨ Ask AI about Selection"));
          const kv = el("div", { class: "inspector-kv-grid" });
          const rowObj: Record<string, string> = {};
          const rowComparisons: string[] = [];
          tbl.headers.forEach((h, i) => {
            const v = rVals[i] ?? "";
            rowObj[h] = v;
            const prof = profiles[i];
            let note = "";
            if (prof?.type === "number" && v !== "" && Number.isFinite(Number(v)) && prof.mean !== undefined) {
              const diff = Number(v) - prof.mean;
              const zStr = prof.sd && prof.sd > 0 ? ` (${diff >= 0 ? "+" : ""}${(diff / prof.sd).toFixed(1)} SD)` : "";
              note = L(`均值 ${prof.mean} · ${diff >= 0 ? "高于" : "低于"} ${Math.abs(diff).toFixed(2)}${zStr}`, `Mean ${prof.mean} (${diff >= 0 ? "+" : ""}${diff.toFixed(2)}${zStr})`);
            } else if (prof) {
              const sameCnt = tbl.rows.filter((x) => (x[i] ?? "") === v).length;
              note = L(`同类占 ${Math.round((sameCnt / Math.max(1, tbl.rows.length)) * 100)}% (${sameCnt}/${tbl.rows.length})`, `${sameCnt}/${tbl.rows.length} (${Math.round((sameCnt / Math.max(1, tbl.rows.length)) * 100)}%)`);
            }
            rowComparisons.push(`${h}=${v} [${note}]`);
            const cell = el("div", { class: "inspector-kv-cell" });
            cell.append(el("small", {}, h), el("strong", {}, v || "—"), el("small", {}, note));
            kv.appendChild(cell);
          });
          bAiRow.addEventListener("click", () => {
            st.pinAnalysisContext(
              {
                kind: "row",
                title: L(`样本 ${rowId}（共选 ${Math.max(1, st.selectedDataRows.length)} 行）`, `Row ${rowId} (${Math.max(1, st.selectedDataRows.length)} selected)`),
                filePath: st.activeTablePath || undefined,
                detail: `Selected Row #${focusedTableRowIdx! + 1} (${rowId}) vs cohort:\n${rowComparisons.join("\n")}\n\nAll selected rows (${st.selectedDataRows.length}): ${JSON.stringify(st.selectedDataRows.slice(0, 15))}`,
              },
              { openAgent: true, prefillPrompt: L(`请解读样本 ${rowId}（及我已勾选的数据行）的各项指标含义，对比全队列均值指出异常特征与临床解释：`, `Interpret row ${rowId} (and selected rows) compared to the cohort mean, highlighting notable features:`) },
            );
          });
          const bClsRow = el("button", { type: "button", class: "icon-button" }, "×");
          bClsRow.addEventListener("click", () => { focusedTableRowIdx = null; drawRows(); });
          rBtns.append(bAiRow, bClsRow);
          rTop.appendChild(rBtns);
          rowCard.append(rTop, kv);
          stage.appendChild(rowCard);
        }

        const q = tableFilter.trim().toLowerCase();
        const indexed = tbl.rows.map((row, rawIdx) => ({ row, rawIdx })).filter(({ row }) => !q || row.join(" ").toLowerCase().includes(q));
        if (tableSortCol !== null && tableSortCol >= 0 && tableSortCol < tbl.headers.length) {
          const ci = tableSortCol;
          indexed.sort((a, b) => {
            const va = a.row[ci] ?? "";
            const vb = b.row[ci] ?? "";
            const na = Number(va), nb = Number(vb);
            const cmp = Number.isFinite(na) && Number.isFinite(nb) && va !== "" && vb !== ""
              ? na - nb
              : va.localeCompare(vb, "zh-CN");
            return tableSortAsc ? cmp : -cmp;
          });
        }
        const pages = Math.max(1, Math.ceil(indexed.length / tablePageSize));
        tablePage = Math.max(0, Math.min(tablePage, pages - 1));
        const slice = indexed.slice(tablePage * tablePageSize, (tablePage + 1) * tablePageSize);

        const wrap = el("div", { class: "data-table-wrap surface-card", style: "padding:0;" });
        const ht = el("table", { class: "data-table" });
        const thead = el("thead");
        const htr = el("tr");
        htr.appendChild(el("th", {}, "#"));
        tbl.headers.forEach((h, cIdx) => {
          const mark = tableSortCol === cIdx ? (tableSortAsc ? " ↑" : " ↓") : "";
          const th = el("th", { class: `sortable-th${focusedTableCol === h ? " col-focused" : ""}`, title: L("点击排序（Shift+点击解剖此列）", "Click to sort (Shift+Click to inspect column)") }, `${h}${mark}`);
          th.addEventListener("click", (ev) => {
            if (ev.shiftKey) {
              focusedTableCol = focusedTableCol === h ? null : h;
            } else {
              if (tableSortCol === cIdx) tableSortAsc = !tableSortAsc;
              else { tableSortCol = cIdx; tableSortAsc = true; }
            }
            drawRows();
          });
          htr.appendChild(th);
        });
        if (tableEditMode) htr.appendChild(el("th", {}, "删"));
        thead.appendChild(htr);
        ht.appendChild(thead);
        const tb = el("tbody");
        slice.forEach(({ row, rawIdx }) => {
          const tr = el("tr", { style: tableEditMode ? "" : "cursor:pointer;" });
          tr.appendChild(el("td", {}, String(rawIdx + 1)));
          tbl.headers.forEach((_, cIdx) => {
            const val = row[cIdx] ?? "";
            if (tableEditMode) {
              const td = el("td", { style: "padding:2px 4px;" });
              const inp = el("input", { type: "text", class: "data-cell-input" }) as HTMLInputElement;
              inp.value = val;
              inp.addEventListener("input", () => { tbl.rows[rawIdx][cIdx] = inp.value; });
              td.appendChild(inp);
              tr.appendChild(td);
            } else {
              tr.appendChild(el("td", { class: focusedTableCol === tbl.headers[cIdx] ? "col-focused" : "" }, val));
            }
          });
          if (tableEditMode) {
            const tdDel = el("td", { style: "padding:2px 4px;" });
            const bd = el("button", { type: "button", class: "icon-button", style: "width:22px;height:22px;min-height:22px;" }, "×");
            bd.addEventListener("click", () => { tbl.rows.splice(rawIdx, 1); drawRows(); });
            tdDel.appendChild(bd);
            tr.appendChild(tdDel);
          } else {
            if (focusedTableRowIdx === rawIdx) tr.classList.add("row-selected");
            tr.addEventListener("click", () => {
              const obj: Record<string, string> = {};
              tbl.headers.forEach((h, i) => { obj[h] = row[i] ?? ""; });
              const key = JSON.stringify(obj);
              const found = st.selectedDataRows.findIndex((x) => JSON.stringify(x) === key);
              if (found >= 0) { st.selectedDataRows.splice(found, 1); }
              else { st.selectedDataRows.push(obj); }
              focusedTableRowIdx = rawIdx;
              drawRows();
              st.toast(L(`已查看第 ${rawIdx + 1} 行对应详情（已选 ${st.selectedDataRows.length} 行）`, `Inspecting row #${rawIdx + 1} (${st.selectedDataRows.length} selected)`));
            });
          }
          tb.appendChild(tr);
        });
        ht.appendChild(tb);
        wrap.appendChild(ht);

        const pager = el("div", { class: "pager-bar" });
        const pInfo = el("span", { style: "color:var(--color-meta);" }, `第 ${tablePage + 1} / ${pages} 页（筛选后 ${indexed.length} 行）`);
        const pCtrls = el("div", { class: "row", style: "gap:6px;" });
        const szSel = el("select", { style: "padding:2px 6px;font-size:11.5px;" }) as HTMLSelectElement;
        for (const sz of [25, 50, 100]) {
          const o = el("option", { value: String(sz) }, `每页 ${sz} 行`);
          if (sz === tablePageSize) o.selected = true;
          szSel.appendChild(o);
        }
        szSel.addEventListener("change", () => { tablePageSize = Number(szSel.value) || 25; tablePage = 0; drawRows(); });
        const bPrev = el("button", { type: "button", class: "small-button" }, "← 上一页");
        bPrev.disabled = tablePage <= 0;
        bPrev.addEventListener("click", () => { tablePage--; drawRows(); });
        const bNext = el("button", { type: "button", class: "small-button" }, "下一页 →");
        bNext.disabled = tablePage >= pages - 1;
        bNext.addEventListener("click", () => { tablePage++; drawRows(); });
        pCtrls.append(szSel, bPrev, bNext);
        pager.append(pInfo, pCtrls);
        wrap.appendChild(pager);
        stage.appendChild(wrap);
      };

      filterIn.oninput = () => { tableFilter = filterIn.value; tablePage = 0; drawRows(); };
      drawRows();
    } catch (err) {
      stage.appendChild(el("div", { class: "empty-state" }, `读取表格失败：${err}`));
    }
  })();
}

// ---------- 4. Interactive SVG Charts ----------
function renderChartTab(body: HTMLElement, proj: ResearchProject, st: AppState): void {
  const plugin = getPlugin();
  body.textContent = "";
  const csvFiles = st.files.filter((f) => f.kind === "table");
  if (!st.activeTablePath && csvFiles.length) st.activeTablePath = csvFiles[0].path;

  const bar = el("div", { class: "pane-toolbar" });
  const tSel = el("select", { style: "padding:3px 6px;" }) as HTMLSelectElement;
  for (const [v, l] of [
    ["scatter", "散点图（含回归趋势线）"],
    ["boxplot", "分组箱线图 (Box Plot)"],
    ["bar", "柱状图"],
    ["line", "折线图"],
    ["hist", "直方图"],
    ["pubyear", "Zotero 文献年份分布"],
  ] as const) {
    const o = el("option", { value: v }, l);
    if (chartType === v) o.selected = true;
    tSel.appendChild(o);
  }
  tSel.addEventListener("change", () => { chartType = tSel.value as any; renderChartTab(body, proj, st); });

  const xSel = el("select", { style: "padding:3px 6px;" }) as HTMLSelectElement;
  const ySel = el("select", { style: "padding:3px 6px;" }) as HTMLSelectElement;
  const stage = el("div", { style: "flex:1;overflow:auto;padding:16px;background:var(--color-canvas);" });

  const bSvg = el("button", { type: "button", class: "small-button" }, "复制 SVG");
  bSvg.addEventListener("click", () => {
    const svg = stage.querySelector("svg");
    if (svg) { copyText(svg.outerHTML); st.toast("已复制 SVG 源码。"); }
  });
  const bSaveFig = el("button", { type: "button", class: "small-button verified-btn", title: "将当前图表保存为项目 figures/*.svg，可直接进行区域框选批注" }, "保存到 figures/");
  bSaveFig.addEventListener("click", async () => {
    const svg = stage.querySelector("svg");
    if (!svg) return;
    const rel = `figures/chart_${chartType}_${Date.now().toString(36).slice(-4)}.svg`;
    const xml = svg.outerHTML.includes("xmlns=")
      ? svg.outerHTML
      : svg.outerHTML.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
    await plugin?.store?.writeProjectTextFile?.(proj.id, rel, xml, { summary: `保存交互图表 (${chartType})` });
    st.toast(`已保存图表至 ${rel}（可在文件或图片批注中查看）！`);
    await st.reload({ soft: true });
  });
  const bClr = el("button", { type: "button", class: "small-button" }, L(`清空选区（${st.selectedDataRows.length}）`, `Clear (${st.selectedDataRows.length})`));
  bClr.addEventListener("click", () => { st.selectedDataRows = []; focusedChartSummary = null; renderChartTab(body, proj, st); });

  const bAiChart = el("button", { type: "button", class: "small-button verified-btn" }, L("✨ AI 解读此图", "✨ Ask AI about Chart"));
  bAiChart.addEventListener("click", () => {
    const detail = focusedChartSummary
      ? `${focusedChartSummary.title}\n${focusedChartSummary.detail}\nSelected rows (${st.selectedDataRows.length}): ${JSON.stringify(st.selectedDataRows.slice(0, 15))}`
      : `Chart type: ${chartType}, Table: ${st.activeTablePath || "(Zotero papers)"}, X=${chartXCol}, Y=${chartYCol}, Selected points=${st.selectedDataRows.length}. Rows: ${JSON.stringify(st.selectedDataRows.slice(0, 15))}`;
    st.pinAnalysisContext(
      { kind: "chart", title: `${chartType}: ${chartXCol || "X"} vs ${chartYCol || "Y"}`, filePath: st.activeTablePath || undefined, detail },
      { openAgent: true, prefillPrompt: L(`请解读当前图表（${chartType}，${chartXCol} vs ${chartYCol}）及我点选的数据点含义、趋势与离群点：`, `Interpret this ${chartType} chart (${chartXCol} vs ${chartYCol}) and the selected points:`) },
    );
  });

  bar.append(tSel, xSel, ySel, bSvg, bSaveFig, bClr, bAiChart);
  body.append(bar, stage);

  const renderChartInspector = (container: HTMLElement) => {
    const existing = container.querySelector(".chart-inspector-slot");
    if (existing) existing.remove();
    const slot = el("div", { class: "chart-inspector-slot", style: "margin-top:10px;" });
    if (!focusedChartSummary) {
      slot.appendChild(el("div", { class: "surface-card", style: "padding:8px 12px;font-size:12px;color:var(--color-meta);" },
        L("💡 点击图中任意散点、柱条或箱体，下方将立即显示它对应的原始样本每一列数值、残差/四分位数，并可一键送给 AI 解读。",
          "💡 Click any point, bar, or box above to inspect its exact underlying row values, quartiles/residuals, and ask AI."),
      ));
      container.appendChild(slot);
      return;
    }
    const card = el("div", { class: "inspector-card" });
    const top = el("div", { class: "row", style: "justify-content:space-between;gap:6px;" });
    top.appendChild(el("strong", { style: "font-size:12.5px;color:var(--color-accent-strong);" }, `◔ ${focusedChartSummary.title}`));
    const bAskPt = el("button", { type: "button", class: "small-button verified-btn" }, L("✨ AI 解读选中部分", "✨ Ask AI about Point/Group"));
    bAskPt.addEventListener("click", () => {
      st.pinAnalysisContext(
        { kind: "chart", title: focusedChartSummary!.title, filePath: st.activeTablePath || undefined, detail: `${focusedChartSummary!.detail}\nRows: ${JSON.stringify(focusedChartSummary!.rows.slice(0, 12))}` },
        { openAgent: true, prefillPrompt: L(`请重点解读我在图表中点选的「${focusedChartSummary!.title}」对应的数据含义及为何呈现该位置：`, `Explain the selected chart element "${focusedChartSummary!.title}" and its underlying values:`) },
      );
    });
    top.appendChild(bAskPt);
    card.appendChild(top);
    card.appendChild(el("div", { style: "font-size:12px;color:var(--color-muted);white-space:pre-line;" }, focusedChartSummary.detail));
    if (focusedChartSummary.rows.length === 1) {
      const kv = el("div", { class: "inspector-kv-grid" });
      for (const [k, v] of Object.entries(focusedChartSummary.rows[0])) {
        const cell = el("div", { class: "inspector-kv-cell" });
        cell.append(el("small", {}, k), el("strong", {}, v || "—"));
        kv.appendChild(cell);
      }
      card.appendChild(kv);
    }
    slot.appendChild(card);
    container.appendChild(slot);
  };

  const draw = (tbl: ParsedTable | null) => {
    stage.textContent = "";
    const W = 720, H = 360, pad = { l: 56, r: 24, t: 24, b: 44 };
    const card = el("div", { class: "surface-card", style: "padding:16px;" });
    const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", style: "max-height:420px;display:block;" });

    if (chartType === "pubyear") {
      const counts = new Map<string, number>();
      for (const p of st.papers) counts.set(p.year || "未知", (counts.get(p.year || "未知") || 0) + 1);
      const entries = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      if (!entries.length) {
        stage.appendChild(el("div", { class: "empty-state" }, "项目尚未关联 Zotero 文献。"));
        return;
      }
      const maxV = Math.max(1, ...entries.map((e) => e[1]));
      const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
      const bw = Math.max(16, pw / entries.length - 10);
      entries.forEach(([yr, cnt], idx) => {
        const x = pad.l + (idx + 0.5) * (pw / entries.length) - bw / 2;
        const bh = (cnt / maxV) * ph;
        const y = pad.t + ph - bh;
        svg.appendChild(svgEl("rect", { x, y, width: bw, height: bh, rx: 4, fill: "#5046c8" }));
        svg.appendChild(svgEl("text", { x: x + bw / 2, y: y - 5, "text-anchor": "middle", "font-size": 11, fill: "var(--color-ink, #20212b)" }, String(cnt)));
        svg.appendChild(svgEl("text", { x: x + bw / 2, y: H - 16, "text-anchor": "middle", "font-size": 11, fill: "var(--color-meta, #676a79)" }, yr));
      });
      card.appendChild(svg);
      stage.appendChild(card);
      return;
    }

    if (!tbl || !tbl.headers.length) {
      const emp = el("div", { class: "empty-state" });
      emp.appendChild(el("span", {}, "请先在「数据表格」打开或生成 CSV 文件，或切换至「Zotero 文献年份分布」。"));
      const bLd = el("button", { type: "button", class: "small-button primary" }, "加载示例队列数据");
      bLd.addEventListener("click", async () => {
        await plugin?.store?.populateSampleResearchPack?.(proj.id, false);
        st.activeTablePath = "data/sample_cohort_v2.csv";
        await st.reload();
      });
      emp.appendChild(bLd);
      stage.appendChild(emp);
      return;
    }
    xSel.textContent = "";
    ySel.textContent = "";
    const profs = profileTable(tbl);
    const nums = profs.filter((p) => p.type === "number").map((p) => p.name);
    const cats = profs.filter((p) => p.type !== "number" && p.unique >= 2 && p.unique <= 8).map((p) => p.name);
    if (chartType === "boxplot" && (!chartXCol || !cats.includes(chartXCol)) && cats.length) {
      chartXCol = cats[0];
    }
    if (!chartXCol || !tbl.headers.includes(chartXCol)) chartXCol = nums[0] || tbl.headers[0];
    if (!chartYCol || !tbl.headers.includes(chartYCol)) chartYCol = nums[1] || nums[0] || tbl.headers[0];
    for (const h of tbl.headers) {
      const ox = el("option", { value: h }, `X：${h}`);
      if (h === chartXCol) ox.selected = true;
      xSel.appendChild(ox);
      const oy = el("option", { value: h }, `Y：${h}`);
      if (h === chartYCol) oy.selected = true;
      ySel.appendChild(oy);
    }
    xSel.onchange = () => { chartXCol = xSel.value; draw(tbl); };
    ySel.onchange = () => { chartYCol = ySel.value; draw(tbl); };

    const xi = tbl.headers.indexOf(chartXCol), yi = tbl.headers.indexOf(chartYCol);
    const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
    svg.appendChild(svgEl("line", { x1: pad.l, y1: pad.t, x2: pad.l, y2: pad.t + ph, stroke: "var(--color-hairline-strong, #c2c4d0)" }));
    svg.appendChild(svgEl("line", { x1: pad.l, y1: pad.t + ph, x2: pad.l + pw, y2: pad.t + ph, stroke: "var(--color-hairline-strong, #c2c4d0)" }));
    const drawYTicks = (yLow: number, yHigh: number) => {
      for (let t = 0; t <= 4; t++) {
        const frac = t / 4;
        const val = yLow + (yHigh - yLow) * frac;
        const yy = pad.t + ph - frac * ph;
        svg.appendChild(svgEl("line", { x1: pad.l - 4, y1: yy, x2: pad.l + pw, y2: yy, stroke: "var(--color-divider, #eceef3)", "stroke-dasharray": t === 0 ? "" : "3 3" }));
        svg.appendChild(svgEl("text", { x: pad.l - 8, y: yy + 3.5, "text-anchor": "end", "font-size": 10, fill: "var(--color-meta, #676a79)" }, Number.isInteger(val) ? String(val) : val.toFixed(1)));
      }
    };

    if (chartType === "boxplot") {
      const groups = new Map<string, Array<{ val: number; row: string[]; rowIdx: number }>>();
      tbl.rows.forEach((r, rowIdx) => {
        const g = String(r[xi] ?? "").trim() || "未分组";
        const v = Number(r[yi]);
        if (!Number.isFinite(v)) return;
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g)!.push({ val: v, row: r, rowIdx });
      });
      const entries = [...groups.entries()].slice(0, 10);
      if (!entries.length) {
        stage.appendChild(el("div", { class: "empty-state" }, "所选 Y 列暂无有效数值，请切换数值型 Y 列。"));
        return;
      }
      const allVals = entries.flatMap(([, arr]) => arr.map((x) => x.val));
      const vMin = Math.min(...allVals), vMax = Math.max(...allVals);
      const margin = (vMax - vMin) * 0.12 || 1;
      const yLow = vMin - margin, yHigh = vMax + margin;
      const ys = (v: number) => pad.t + ph - ((v - yLow) / (yHigh - yLow || 1)) * ph;
      drawYTicks(yLow, yHigh);
      const quantile = (sorted: number[], q: number) => {
        const pos = (sorted.length - 1) * q;
        const base = Math.floor(pos);
        const rest = pos - base;
        return sorted[base + 1] !== undefined ? sorted[base] + rest * (sorted[base + 1] - sorted[base]) : sorted[base];
      };
      const palette = ["#5046c8", "#168361", "#a96210", "#2558b8", "#b43c5c"];
      const slotW = pw / entries.length;
      const boxW = Math.max(24, Math.min(72, slotW * 0.46));

      entries.forEach(([gName, arr], gIdx) => {
        const sorted = arr.map((a) => a.val).sort((a, b) => a - b);
        const q1 = quantile(sorted, 0.25);
        const med = quantile(sorted, 0.5);
        const q3 = quantile(sorted, 0.75);
        const iqr = q3 - q1;
        const wLow = sorted.find((v) => v >= q1 - 1.5 * iqr) ?? sorted[0];
        const wHigh = [...sorted].reverse().find((v) => v <= q3 + 1.5 * iqr) ?? sorted[sorted.length - 1];
        const cx = pad.l + (gIdx + 0.5) * slotW;
        const color = palette[gIdx % palette.length];

        svg.appendChild(svgEl("line", { x1: cx, y1: ys(wHigh), x2: cx, y2: ys(wLow), stroke: color, "stroke-width": 1.6, "stroke-dasharray": "3 2" }));
        svg.appendChild(svgEl("line", { x1: cx - boxW * 0.28, y1: ys(wHigh), x2: cx + boxW * 0.28, y2: ys(wHigh), stroke: color, "stroke-width": 1.6 }));
        svg.appendChild(svgEl("line", { x1: cx - boxW * 0.28, y1: ys(wLow), x2: cx + boxW * 0.28, y2: ys(wLow), stroke: color, "stroke-width": 1.6 }));
        const boxRect = svgEl("rect", {
          x: cx - boxW / 2,
          y: ys(q3),
          width: boxW,
          height: Math.max(3, ys(q1) - ys(q3)),
          rx: 4,
          fill: color,
          "fill-opacity": 0.16,
          stroke: color,
          "stroke-width": 1.8,
          style: "cursor:pointer;",
        });
        boxRect.addEventListener("click", () => {
          const groupRows = arr.map((pt) => {
            const o: Record<string, string> = {};
            tbl.headers.forEach((h, k) => { o[h] = pt.row[k] ?? ""; });
            return o;
          });
          focusedChartSummary = {
            title: L(`分组箱体：${gName}（n=${arr.length}）`, `Group Box: ${gName} (n=${arr.length})`),
            detail: L(
              `变量 ${chartYCol} 在「${gName}」组分布：中位数=${med.toFixed(2)}，四分位距 IQR=${iqr.toFixed(2)}（Q1=${q1.toFixed(2)} ~ Q3=${q3.toFixed(2)}），须线范围 ${wLow.toFixed(2)} ~ ${wHigh.toFixed(2)}`,
              `${chartYCol} in "${gName}": Median=${med.toFixed(2)}, IQR=${iqr.toFixed(2)} (Q1=${q1.toFixed(2)}–Q3=${q3.toFixed(2)}), whiskers ${wLow.toFixed(2)}–${wHigh.toFixed(2)}`,
            ),
            rows: groupRows,
          };
          renderChartInspector(stage);
        });
        svg.appendChild(boxRect);
        svg.appendChild(svgEl("line", { x1: cx - boxW / 2, y1: ys(med), x2: cx + boxW / 2, y2: ys(med), stroke: color, "stroke-width": 2.6 }));
        svg.appendChild(svgEl("text", { x: cx + boxW / 2 + 5, y: ys(med) + 4, "font-size": 10.5, fill: color, "font-weight": 600 }, med.toFixed(2)));

        arr.forEach((pt, j) => {
          const jitter = ((j % 5) - 2) * (boxW * 0.09);
          const dot = svgEl("circle", { cx: cx + jitter, cy: ys(pt.val), r: 4.5, fill: color, stroke: "#fff", "stroke-width": 1.2, style: "cursor:pointer;" });
          dot.addEventListener("click", () => {
            const obj: Record<string, string> = {};
            tbl.headers.forEach((h, k) => { obj[h] = pt.row[k] ?? ""; });
            st.selectedDataRows.push(obj);
            const idLbl = pt.row[0] || `#${pt.rowIdx + 1}`;
            focusedChartSummary = {
              title: L(`散点样本 ${idLbl}（${gName} · ${chartYCol}=${pt.val}）`, `Sample ${idLbl} (${gName} · ${chartYCol}=${pt.val})`),
              detail: L(
                `属于「${gName}」组（组中位=${med.toFixed(2)}，Q1=${q1.toFixed(2)}，Q3=${q3.toFixed(2)}）；该点偏离组中位数 ${(pt.val - med >= 0 ? "+" : "")}${(pt.val - med).toFixed(2)}`,
                `Group "${gName}" (median=${med.toFixed(2)}, Q1=${q1.toFixed(2)}, Q3=${q3.toFixed(2)}); delta from median: ${(pt.val - med >= 0 ? "+" : "")}${(pt.val - med).toFixed(2)}`,
              ),
              rows: [obj],
            };
            renderChartInspector(stage);
            st.toast(L(`已查看并绑定样本 ${idLbl}（共 ${st.selectedDataRows.length} 行）`, `Pinned sample ${idLbl} (${st.selectedDataRows.length} selected)`));
          });
          svg.appendChild(dot);
        });
        svg.appendChild(svgEl("text", { x: cx, y: H - 16, "text-anchor": "middle", "font-size": 11.5, fill: "var(--color-ink, #20212b)", "font-weight": 600 }, `${gName} (n=${arr.length})`));
      });
      svg.appendChild(svgEl("text", { x: W / 2, y: 16, "text-anchor": "middle", "font-size": 11.5, fill: "var(--color-meta, #676a79)" }, `分组箱线图：按 ${chartXCol} 对比 ${chartYCol}（点击箱体或散点查看对应样本）`));
      card.appendChild(svg);
      stage.appendChild(card);
      renderChartInspector(stage);
      return;
    }

    if (chartType === "hist") {
      const vals = tbl.rows.map((r) => Number(r[xi])).filter(Number.isFinite);
      if (!vals.length) return;
      const min = Math.min(...vals), max = Math.max(...vals), bins = 8, span = max - min || 1;
      const counts = new Array(bins).fill(0);
      vals.forEach((v) => counts[Math.min(bins - 1, Math.floor(((v - min) / span) * bins))]++);
      const maxC = Math.max(1, ...counts);
      counts.forEach((c, idx) => {
        const bw = pw / bins - 6, x = pad.l + idx * (pw / bins) + 3, bh = (c / maxC) * ph;
        svg.appendChild(svgEl("rect", { x, y: pad.t + ph - bh, width: bw, height: bh, rx: 3, fill: "#168361" }));
      });
      card.appendChild(svg);
      stage.appendChild(card);
      return;
    }

    const pts = tbl.rows.map((r, rowIdx) => ({ rowIdx, row: r, xNum: Number(r[xi]), yNum: Number(r[yi]) })).filter((p) => Number.isFinite(p.yNum));
    if (!pts.length) return;
    const yMin = Math.min(0, ...pts.map((p) => p.yNum)), yMax = Math.max(...pts.map((p) => p.yNum)) || 1;
    const ys = (v: number) => pad.t + ph - ((v - yMin) / (yMax - yMin || 1)) * ph;
    drawYTicks(yMin, yMax);

    if (chartType === "bar") {
      const bw = Math.max(10, Math.min(44, pw / pts.length - 8));
      pts.forEach((p, i) => {
        const cx = pad.l + (i + 0.5) * (pw / pts.length);
        const y = ys(p.yNum);
        const rect = svgEl("rect", { x: cx - bw / 2, y, width: bw, height: Math.max(2, pad.t + ph - y), rx: 3, fill: "#5046c8", style: "cursor:pointer;" });
        rect.addEventListener("click", () => {
          const obj: Record<string, string> = {};
          tbl.headers.forEach((h, k) => { obj[h] = p.row[k] ?? ""; });
          st.selectedDataRows.push(obj);
          st.toast(`已绑定第 ${p.rowIdx + 1} 行至智能体上下文（共 ${st.selectedDataRows.length} 行）`);
        });
        svg.appendChild(rect);
      });
    } else {
      const allNum = pts.every((p) => Number.isFinite(p.xNum));
      const xVals = allNum ? pts.map((p) => p.xNum) : pts.map((_, i) => i);
      const xMin = Math.min(...xVals), xMax = Math.max(...xVals) || 1;
      const xs = (v: number) => pad.l + ((v - xMin) / (xMax - xMin || 1)) * pw;
      if (allNum && xMax > xMin) {
        for (let t = 0; t <= 4; t++) {
          const frac = t / 4;
          const xv = xMin + (xMax - xMin) * frac;
          const xx = pad.l + frac * pw;
          svg.appendChild(svgEl("text", { x: xx, y: pad.t + ph + 15, "text-anchor": "middle", "font-size": 10, fill: "var(--color-meta, #676a79)" }, Number.isInteger(xv) ? String(xv) : xv.toFixed(1)));
        }
      }
      let regModel: { slope: number; intercept: number; r2: number; r: number } | null = null;
      if (chartType === "line") {
        const d = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${xs(allNum ? p.xNum : i)} ${ys(p.yNum)}`).join(" ");
        svg.appendChild(svgEl("path", { d, fill: "none", stroke: "#5046c8", "stroke-width": 2.2 }));
      } else if (chartType === "scatter" && allNum && pts.length >= 2 && xMax > xMin) {
        try {
          const reg = linearRegression(pts.map((p) => p.xNum), pts.map((p) => p.yNum));
          regModel = reg;
          const y1 = reg.intercept + reg.slope * xMin;
          const y2 = reg.intercept + reg.slope * xMax;
          svg.appendChild(svgEl("line", {
            x1: xs(xMin),
            y1: Math.max(pad.t, Math.min(pad.t + ph, ys(y1))),
            x2: xs(xMax),
            y2: Math.max(pad.t, Math.min(pad.t + ph, ys(y2))),
            stroke: "#168361",
            "stroke-width": 1.8,
            "stroke-dasharray": "5 4",
          }));
          const sign = reg.intercept >= 0 ? "+" : "-";
          svg.appendChild(svgEl("text", {
            x: pad.l + 8,
            y: pad.t + 14,
            "font-size": 11,
            fill: "#168361",
            "font-weight": 600,
          }, `线性回归拟合：y = ${reg.slope}x ${sign} ${Math.abs(reg.intercept)}（R² = ${reg.r2}，r = ${reg.r}）`));
        } catch {
          // ignore degenerate regression
        }
      }
      pts.forEach((p, i) => {
        const dot = svgEl("circle", { cx: xs(allNum ? p.xNum : i), cy: ys(p.yNum), r: 6, fill: "#5046c8", stroke: "#fff", "stroke-width": 1.6, style: "cursor:pointer;" });
        dot.addEventListener("click", () => {
          const obj: Record<string, string> = {};
          tbl.headers.forEach((h, k) => { obj[h] = p.row[k] ?? ""; });
          st.selectedDataRows.push(obj);
          dot.setAttribute("fill", "#168361");
          const idLbl = p.row[0] || `#${p.rowIdx + 1}`;
          let residNote = "";
          if (regModel && Number.isFinite(p.xNum)) {
            const pred = regModel.intercept + regModel.slope * p.xNum;
            const resid = p.yNum - pred;
            residNote = L(
              `\n回归预测值=${pred.toFixed(2)}，残差 Δ=${resid >= 0 ? "+" : ""}${resid.toFixed(2)}（R²=${regModel.r2}）`,
              `\nPredicted=${pred.toFixed(2)}, Residual=${resid >= 0 ? "+" : ""}${resid.toFixed(2)} (R²=${regModel.r2})`,
            );
          }
          focusedChartSummary = {
            title: L(`样本 ${idLbl}（${chartXCol}=${p.row[xi] ?? i}, ${chartYCol}=${p.yNum}）`, `Sample ${idLbl} (${chartXCol}=${p.row[xi] ?? i}, ${chartYCol}=${p.yNum})`),
            detail: L(`来源表：${st.activeTablePath} · 第 ${p.rowIdx + 1} 行${residNote}`, `Source: ${st.activeTablePath} · Row #${p.rowIdx + 1}${residNote}`),
            rows: [obj],
          };
          renderChartInspector(stage);
          st.toast(L(`已查看并绑定第 ${p.rowIdx + 1} 行（共 ${st.selectedDataRows.length} 行）`, `Inspecting row #${p.rowIdx + 1} (${st.selectedDataRows.length} selected)`));
        });
        svg.appendChild(dot);
      });
    }
    svg.appendChild(svgEl("text", { x: W / 2, y: H - 6, "text-anchor": "middle", "font-size": 11, fill: "var(--color-meta, #676a79)" }, `${chartXCol} vs ${chartYCol}（点击任意数据点查看完整样本字段并送 AI 解读）`));
    card.appendChild(svg);
    stage.appendChild(card);
    renderChartInspector(stage);
  };

  if (chartType === "pubyear") draw(null);
  else if (st.activeTablePath) {
    const cached = tableCache.get(`${proj.id}:${st.activeTablePath}`);
    if (cached) draw(cached);
    else void plugin?.store?.readProjectTextFile?.(proj.id, st.activeTablePath).then(({ content }: { content: string }) => {
      const parsed = parseDelimitedTable(content);
      tableCache.set(`${proj.id}:${st.activeTablePath}`, parsed);
      draw(parsed);
    });
  } else draw(null);
}

// ---------- 2B. Live HTML Sandbox Preview ----------
function renderHtmlPreviewTab(body: HTMLElement, proj: ResearchProject, st: AppState, relPath: string): void {
  const plugin = getPlugin();
  body.textContent = "";
  const modeKey = `${proj.id}:${relPath}`;
  let mode = htmlModeByTab.get(modeKey) || "preview";

  const bar = el("div", { class: "pane-toolbar" });
  bar.appendChild(el("strong", { class: "lead mono", style: "font-size:12px;" }, relPath));
  const seg = el("div", { class: "seg-group" });
  const ta = el("textarea", { class: "code-editor" }) as HTMLTextAreaElement;
  st.registerEditor(ta, relPath, proj.id);
  const frame = el("iframe", { class: "html-sandbox-frame", sandbox: "allow-scripts" }) as HTMLIFrameElement;
  const splitBox = el("div", { class: "editor-split single" });

  const applyMode = () => {
    htmlModeByTab.set(modeKey, mode);
    splitBox.className = `editor-split${mode === "split" ? "" : " single"}`;
    ta.hidden = mode === "preview";
    frame.hidden = mode === "code";
    if (!frame.hidden) frame.srcdoc = ta.value;
  };
  for (const [v, l] of [["preview", "实时预览"], ["split", "分栏"], ["code", "源码"]] as const) {
    const b = el("button", { type: "button", class: `seg-btn${mode === v ? " active" : ""}` }, l);
    b.addEventListener("click", () => {
      mode = v;
      seg.querySelectorAll(".seg-btn").forEach((n, idx) => n.classList.toggle("active", ["preview", "split", "code"][idx] === v));
      applyMode();
    });
    seg.appendChild(b);
  }
  const bSave = el("button", { type: "button", class: "small-button primary" }, "保存 HTML");
  bSave.addEventListener("click", async () => {
    await plugin?.store?.writeProjectTextFile?.(proj.id, relPath, ta.value, { summary: "更新 HTML 报告" });
    frame.srcdoc = ta.value;
    st.toast(`已保存 ${relPath}`);
    await st.reload({ soft: true });
  });
  bar.append(seg, bSave);
  ta.addEventListener("input", () => { if (!frame.hidden) frame.srcdoc = ta.value; });
  splitBox.append(ta, frame);
  body.append(bar, splitBox);
  applyMode();

  void plugin?.store?.readProjectTextFile?.(proj.id, relPath).then(({ content }: { content: string }) => {
    ta.value = content;
    frame.srcdoc = content;
  });
}

// ---------- 2C. Project PDF Preview ----------
function renderPdfPreviewTab(body: HTMLElement, proj: ResearchProject, st: AppState, relPath: string): void {
  const plugin = getPlugin();
  body.textContent = "";
  const bar = el("div", { class: "pane-toolbar" });
  bar.appendChild(el("strong", { class: "lead mono", style: "font-size:12px;" }, `PDF 查看器 · ${relPath}`));
  const bSave = el("button", { type: "button", class: "small-button" }, "另存为…");
  bar.appendChild(bSave);
  const frameWrap = el("div", { style: "flex:1;min-height:0;background:var(--color-canvas);display:flex;" });
  body.append(bar, frameWrap);

  void plugin?.store?.readProjectBinaryFile?.(proj.id, relPath).then(({ bytes }: { bytes: Uint8Array }) => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const url = URL.createObjectURL(new Blob([copy], { type: "application/pdf" }));
    const emb = el("embed", { src: url, type: "application/pdf", style: "width:100%;height:100%;border:0;" });
    frameWrap.appendChild(emb);
    bSave.addEventListener("click", () => void plugin?.actions?.saveBinaryWithFilePicker?.(bytes, relPath.split("/").pop() || "document.pdf", "PDF (*.pdf)", "*.pdf"));
  }).catch((err: any) => {
    frameWrap.appendChild(el("div", { class: "empty-state", style: "margin:auto;" }, `无法读取 PDF：${err}`));
  });
}

// ---------- 5. Persistent Multi-Cell Notebook & UTF-8 Console ----------
function renderNotebookTab(body: HTMLElement, proj: ResearchProject, st: AppState): void {
  const plugin = getPlugin();
  body.textContent = "";

  const topBar = el("div", { class: "pane-toolbar" });
  const envBadge = el("span", { class: "pill pill-accent" }, "JS 统计就绪 · 正在检测 R/Python…");
  const lead = el("div", { class: "lead" });
  lead.append(el("strong", {}, "多单元交互笔记本"), envBadge);

  const bAuto = el("button", { type: "button", class: "small-button verified-btn" }, "自动寻找路径");
  bAuto.addEventListener("click", () => openRuntimeSettingsModal(st));

  const bAddCell = el("button", { type: "button", class: "small-button" }, "+ 新增单元格");
  const bRunAll = el("button", { type: "button", class: "small-button primary" }, "运行全部");
  const bStop = el("button", { type: "button", class: "small-button danger-btn" }, "中断");
  bStop.addEventListener("click", () => void plugin?.workers?.interrupt?.());
  topBar.append(lead, bAuto, bAddCell, bRunAll, bStop);
  body.appendChild(topBar);

  // Async show live R / Python detection status
  void (plugin?.workers?.discoverRuntimes?.({ force: false, probeVersions: false }) || plugin?.workers?.checkRequirements?.())?.then((rep: any) => {
    if (!rep) return;
    const rStr = rep.rscript?.available ? `R ${rep.rscript.version || "就绪"}` : "无 R";
    const pyStr = rep.python?.available ? `Python ${rep.python.version || "就绪"}` : "无 Python";
    envBadge.textContent = `JS 就绪 · ${rStr} · ${pyStr}`;
  }).catch(() => {});

  const scroll = el("div", { class: "col", style: "flex:1;overflow-y:auto;padding:12px 14px;gap:12px;" });
  const cellsWrap = el("div", { class: "col", style: "gap:12px;" });
  scroll.appendChild(cellsWrap);

  const cells: NotebookCell[] = Array.isArray(proj.notebookCells) && proj.notebookCells.length
    ? proj.notebookCells
    : [{
        id: `cell_${Date.now()}`,
        title: "1. 零依赖内置 JS 统计",
        lang: "js",
        code: `print("关联文献数：", papers.length);\n`,
        stdout: "", stderr: "", exitCode: null, durationMs: 0, plots: [], variables: {}, updatedAt: new Date().toISOString(),
      }];

  const persistCells = async () => {
    await plugin?.store?.saveNotebookCells?.(proj.id, cells);
  };

  const executeCell = async (cell: NotebookCell, outEl: HTMLElement, varsEl: HTMLElement, plotsEl: HTMLElement, btnRun: HTMLButtonElement) => {
    btnRun.disabled = true;
    outEl.textContent = L(`正在运行 [${cell.lang.toUpperCase()}]…`, `Running [${cell.lang.toUpperCase()}]…`);
    try {
      const res = cell.lang === "js"
        ? await plugin.workers.runJs(cell.code, proj.id, st.papers)
        : await plugin.workers.runKernel(cell.lang, cell.code, proj.id);
      cell.stdout = res.stdout || "";
      cell.stderr = res.stderr || "";
      cell.exitCode = res.exitCode;
      cell.durationMs = res.durationMs || 0;
      cell.plots = res.plots || [];
      cell.outputFiles = res.outputFiles || [];
      cell.variables = res.variables || {};
      cell.updatedAt = new Date().toISOString();
      await plugin.store.recordRun(proj.id, { kind: cell.lang, codeOrCmd: cell.code, ...res });
      await persistCells();
      renderCellOutput(cell, outEl, varsEl, plotsEl);
      await st.reload({ soft: true });
    } catch (err) {
      outEl.textContent = L(`执行异常：${err}`, `Execution error: ${err}`);
    } finally {
      btnRun.disabled = false;
    }
  };

  const renderCellOutput = (cell: NotebookCell, outEl: HTMLElement, varsEl: HTMLElement, plotsEl: HTMLElement) => {
    if (cell.exitCode === null && !cell.stdout && !cell.stderr) {
      outEl.textContent = L("按 Ctrl+Enter 或点击「运行」执行此单元格。", "Press Ctrl+Enter or click Run to execute this cell.");
    } else {
      outEl.textContent = `[${cell.lang.toUpperCase()} ${L("退出码", "exit")}=${cell.exitCode} · ${cell.durationMs} ms]\n${cell.stdout}${cell.stderr ? `\n${L("错误输出", "STDERR")}:\n${cell.stderr}` : ""}`;
    }
    varsEl.textContent = "";
    if (cell.exitCode !== null) {
      const bAskCell = el("button", { type: "button", class: "small-button verified-btn" }, L("✨ AI 解读此单元格结果", "✨ Ask AI to Interpret"));
      bAskCell.addEventListener("click", () => {
        const detail = [
          `Notebook Cell: ${cell.title} (${cell.lang.toUpperCase()}, exit=${cell.exitCode}, ${cell.durationMs}ms)`,
          `Code:\n${cell.code.slice(0, 900)}`,
          cell.plots?.length ? `Plots: ${cell.plots.join(", ")}` : "",
          cell.outputFiles?.length ? `Generated tables/files: ${cell.outputFiles.join(", ")}` : "",
          Object.keys(cell.variables || {}).length ? `Variables: ${JSON.stringify(cell.variables)}` : "",
          `STDOUT:\n${(cell.stdout || "").slice(0, 1600)}`,
          cell.stderr ? `STDERR:\n${cell.stderr.slice(0, 600)}` : "",
        ].filter(Boolean).join("\n");
        st.pinAnalysisContext(
          { kind: "run", title: cell.title, detail },
          { openAgent: true, prefillPrompt: L(`请解读笔记本单元格「${cell.title}」的统计输出、变量与生成的图表/表格，给出科研结论表达建议：`, `Interpret the statistical results and outputs of "${cell.title}" and draft publication-ready wording:`) },
        );
      });
      varsEl.appendChild(bAskCell);
    }
    for (const [k, v] of Object.entries(cell.variables || {})) {
      varsEl.appendChild(el("span", { class: "pill pill-accent mono", title: `${k} = ${v}` }, `${k}: ${String(v).slice(0, 36)}`));
    }
    plotsEl.textContent = "";
    for (const ofp of cell.outputFiles || []) {
      const chip = el("span", { class: "output-file-chip" });
      chip.appendChild(el("span", { class: "mono" }, `📄 ${ofp}`));
      const bOpen = el("button", { type: "button", class: "small-button primary" }, L("查看表/文件", "Open"));
      bOpen.addEventListener("click", () => { st.openFileInStudio(ofp, st.splitOpen ? "right" : "left"); st.render(); });
      chip.appendChild(bOpen);
      plotsEl.appendChild(chip);
    }
    for (const pl of cell.plots || []) {
      const card = el("div", { class: "nb-plot-thumb", style: "display:flex;flex-direction:column;gap:5px;padding:6px;" });
      const img = el("img", { alt: pl, style: "cursor:pointer;max-height:130px;border-radius:5px;" }) as HTMLImageElement;
      img.addEventListener("click", () => { st.openFileInStudio(pl); st.render(); });
      void plugin?.store?.readProjectBinaryFile?.(proj.id, pl).then(({ bytes }: { bytes: Uint8Array }) => {
        const ext = pl.split(".").pop()?.toLowerCase();
        const mime = ext === "svg" ? "image/svg+xml" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "image/png";
        const cp = new Uint8Array(bytes.byteLength);
        cp.set(bytes);
        img.src = URL.createObjectURL(new Blob([cp], { type: mime }));
      }).catch(() => {});
      const actRow = el("div", { class: "row", style: "gap:4px;justify-content:space-between;" });
      const bZoom = el("button", { type: "button", class: "small-button" }, L("放大/框选", "Inspect"));
      bZoom.addEventListener("click", () => { st.openFileInStudio(pl); st.render(); });
      const bAiPlot = el("button", { type: "button", class: "small-button verified-btn" }, L("✨ AI 看图", "✨ Ask AI"));
      bAiPlot.addEventListener("click", () => {
        st.pinAnalysisContext(
          { kind: "figure", title: pl.split("/").pop() || pl, filePath: pl, detail: `Plot from cell "${cell.title}" (${cell.lang})\nVariables: ${JSON.stringify(cell.variables || {})}\nStdout:\n${(cell.stdout || "").slice(0, 1200)}` },
          { openAgent: true, prefillPrompt: L(`请解读由「${cell.title}」生成的图表 ${pl}，说明各部分对应的指标含义与主要发现：`, `Explain figure ${pl} produced by "${cell.title}":`) },
        );
      });
      actRow.append(bZoom, bAiPlot);
      card.append(img, el("span", { class: "mono", style: "font-size:10.5px;" }, pl), actRow);
      plotsEl.appendChild(card);
    }
  };

  const runners: Array<() => Promise<void>> = [];

  const drawCells = () => {
    cellsWrap.textContent = "";
    runners.length = 0;

    cells.forEach((cell, idx) => {
      const card = el("div", { class: "surface-card col nb-cell-card" });
      const cHead = el("div", { class: "row", style: "justify-content:space-between;gap:6px;" });
      const titleIn = el("input", { type: "text", style: "flex:1;min-width:160px;font-weight:600;padding:3px 8px;font-size:12.5px;" }) as HTMLInputElement;
      titleIn.value = cell.title;
      titleIn.addEventListener("change", () => { cell.title = titleIn.value; void persistCells(); });

      const langSel = el("select", { style: "padding:3px 7px;font-size:12px;" }) as HTMLSelectElement;
      for (const [v, l] of [["js", "内置 JS（零依赖）"], ["r", "本机 R（自动绘图标注）"], ["python", "本机 Python / Conda"]] as const) {
        const o = el("option", { value: v }, l);
        if (cell.lang === v) o.selected = true;
        langSel.appendChild(o);
      }
      langSel.addEventListener("change", () => { cell.lang = langSel.value as any; void persistCells(); });

      const bRun = el("button", { type: "button", class: "small-button primary" }, "运行");
      const bUp = el("button", { type: "button", class: "icon-button", title: "上移" }, "↑");
      bUp.disabled = idx === 0;
      bUp.addEventListener("click", () => { [cells[idx - 1], cells[idx]] = [cells[idx], cells[idx - 1]]; void persistCells(); drawCells(); });
      const bDn = el("button", { type: "button", class: "icon-button", title: "下移" }, "↓");
      bDn.disabled = idx === cells.length - 1;
      bDn.addEventListener("click", () => { [cells[idx + 1], cells[idx]] = [cells[idx], cells[idx + 1]]; void persistCells(); drawCells(); });
      const bRm = el("button", { type: "button", class: "icon-button", title: "删除单元格" }, "×");
      bRm.disabled = cells.length <= 1;
      bRm.addEventListener("click", () => { cells.splice(idx, 1); void persistCells(); drawCells(); });

      cHead.append(titleIn, langSel, bRun, bUp, bDn, bRm);

      const codeIn = el("textarea", { class: "code-editor", style: "min-height:115px;border:1px solid var(--color-hairline);border-radius:8px;" }) as HTMLTextAreaElement;
      codeIn.value = cell.code;
      let saveT: number | null = null;
      codeIn.addEventListener("input", () => {
        cell.code = codeIn.value;
        if (saveT) window.clearTimeout(saveT);
        saveT = window.setTimeout(() => void persistCells(), 500);
      });

      const outPre = el("pre", { class: "console-out" });
      const varsRow = el("div", { class: "row" });
      const plotsRow = el("div", { class: "row" });
      renderCellOutput(cell, outPre, varsRow, plotsRow);

      const runOne = () => executeCell(cell, outPre, varsRow, plotsRow, bRun);
      runners.push(runOne);
      bRun.addEventListener("click", () => void runOne());
      codeIn.addEventListener("keydown", (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") { ev.preventDefault(); void runOne(); }
      });

      card.append(cHead, codeIn, outPre, varsRow, plotsRow);
      cellsWrap.appendChild(card);
    });
  };

  bAddCell.addEventListener("click", async () => {
    const res = await modalForm({
      title: "新增笔记本单元格",
      fields: [
        { key: "title", label: "单元格标题", defaultValue: `单元格 ${cells.length + 1}`, required: true },
        {
          key: "lang", label: "执行内核", type: "select", defaultValue: "js",
          options: [
            { value: "js", label: "内置 JS 统计引擎（零依赖）" },
            { value: "r", label: "本机 Rscript（自动捕获图形）" },
            { value: "python", label: "本机 Python（自动捕获 matplotlib）" },
          ],
        },
      ],
      submitLabel: "添加",
    });
    if (!res) return;
    const preset: Record<string, string> = {
      js: `const tbl = parseCSV(await readFile("data/sample_cohort_v2.csv"));\nprint(profile(tbl));\n`,
      r: `df <- read.csv("data/sample_cohort_v2.csv")\nprint(summary(df))\n`,
      python: `import csv\nwith open("data/sample_cohort_v2.csv", encoding="utf-8") as f:\n    print("行数:", len(list(csv.DictReader(f))))\n`,
    };
    cells.push({
      id: `cell_${Date.now().toString(36)}`,
      title: res.title.trim(),
      lang: res.lang as any,
      code: preset[res.lang] || "",
      stdout: "", stderr: "", exitCode: null, durationMs: 0, plots: [], variables: {}, updatedAt: new Date().toISOString(),
    });
    await persistCells();
    drawCells();
  });

  bRunAll.addEventListener("click", async () => {
    bRunAll.disabled = true;
    try {
      for (const fn of runners) await fn();
      st.toast(`已完成 ${runners.length} 个单元格运行。`);
    } finally {
      bRunAll.disabled = false;
    }
  });

  drawCells();

  if (proj.runs.length) {
    const hDet = el("details", { class: "surface-card", style: "padding:10px 14px;" });
    hDet.appendChild(el("summary", { style: "font-size:12.5px;font-weight:600;cursor:pointer;" }, `历史运行记录（${proj.runs.length}）`));
    const hCol = el("div", { class: "col", style: "margin-top:8px;gap:6px;" });
    for (const run of proj.runs.slice(0, 12)) {
      const rc = el("div", { class: "row", style: "justify-content:space-between;padding:6px 8px;border:1px solid var(--color-divider);border-radius:7px;font-size:12px;" });
      rc.append(
        el("span", { class: "mono", style: "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" }, `[${run.kind.toUpperCase()}] ${run.codeOrCmd.replace(/\s+/g, " ").slice(0, 68)}`),
        el("span", { class: `pill ${run.exitCode === 0 ? "pill-ok" : "pill-err"}` }, `码 ${run.exitCode} · ${run.durationMs}ms`),
      );
      hCol.appendChild(rc);
    }
    hDet.appendChild(hCol);
    scroll.appendChild(hDet);
  }

  // Confined UTF-8 Console
  const conCard = el("div", { class: "surface-card col" });
  conCard.appendChild(el("strong", { style: "font-size:13px;" }, "项目命令行终端（UTF-8 · 限定当前项目目录）"));
  const cRow = el("div", { class: "row" });
  const cIn = el("input", { type: "text", class: "mono", style: "flex:1;", placeholder: "输入命令（例如 dir / ls / Rscript analysis/01_eda_stats.R / python analysis/02_subgroup.py）…" }) as HTMLInputElement;
  cIn.value = consoleCmd;
  cIn.addEventListener("input", () => { consoleCmd = cIn.value; });
  const bExec = el("button", { type: "button", class: "small-button verified-btn" }, "执行");
  const cOut = el("pre", { class: "console-out" }, "等待执行命令（按 Enter 执行，中文输出自动启用 UTF-8）。");
  const runCmd = async () => {
    if (!cIn.value.trim()) return;
    bExec.disabled = true;
    cOut.textContent = "执行中…";
    try {
      const res = await plugin.workers.runConsole(cIn.value.trim(), proj.id);
      await plugin.store.recordRun(proj.id, { kind: "console", codeOrCmd: cIn.value.trim(), ...res });
      cOut.textContent = `[退出码=${res.exitCode} · ${res.durationMs} ms]\n${res.stdout}${res.stderr ? `\n错误输出：\n${res.stderr}` : ""}`;
      await st.reload({ soft: true });
    } catch (err) {
      cOut.textContent = `执行失败：${err}`;
    } finally {
      bExec.disabled = false;
    }
  };
  bExec.addEventListener("click", () => void runCmd());
  cIn.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); void runCmd(); } });
  cRow.append(cIn, bExec);
  conCard.append(cRow, cOut);

  scroll.appendChild(conCard);
  body.appendChild(scroll);
}

// ---------- 6. Final Manuscript (3s disk poll + CSL + DOCX export) ----------
function renderManuscriptTab(body: HTMLElement, proj: ResearchProject, st: AppState): void {
  const plugin = getPlugin();
  body.textContent = "";

  const trackBar = el("div", { class: "pane-toolbar" });
  trackBar.append(
    el("span", { class: `pill ${proj.manuscript.status === "missing" ? "pill-err" : "pill-ok"}` },
      proj.manuscript.trackedPath
        ? `${L("终稿追踪", "Tracked")}: ${proj.manuscript.trackedPath} (${msStatusLabel(proj.manuscript.status)})`
        : L("内置文稿草稿", "Built-in Draft"),
    ),
  );
  const pickSel = el("select", { style: "padding:3px 6px;font-size:12px;" }) as HTMLSelectElement;
  pickSel.appendChild(el("option", { value: "" }, L("选择终稿文件…", "Select manuscript file…")));
  for (const f of st.files.filter((x) => x.kind === "markdown" || x.kind === "code" || x.kind === "docx" || x.kind === "text")) {
    const o = el("option", { value: f.path }, f.path);
    if (f.path === proj.manuscript.trackedPath) o.selected = true;
    pickSel.appendChild(o);
  }
  pickSel.addEventListener("change", async () => {
    await plugin?.store?.setTrackedManuscript?.(proj.id, pickSel.value || null);
    if (pickSel.value?.toLowerCase().endsWith(".docx")) {
      st.activeDocxPath = pickSel.value;
      st.openTab({ id: `docx:${pickSel.value}`, kind: "docx", title: pickSel.value.split("/").pop() || "DOCX", path: pickSel.value });
    }
    await st.reload();
  });

  const titleIn = el("input", { type: "text", style: "flex:1;min-width:140px;font-weight:600;padding:3px 8px;" }) as HTMLInputElement;
  titleIn.value = proj.manuscript.title;
  titleIn.addEventListener("change", () => void plugin?.store?.updateManuscript?.(proj.id, { title: titleIn.value }));

  const ta = el("textarea", { class: "code-editor" }) as HTMLTextAreaElement;
  ta.value = proj.manuscript.content;
  st.registerEditor(ta, "终稿写作", proj.id);
  const preview = el("div", { class: "ms-preview" });
  renderSafeMarkdown(preview, ta.value);

  const styleSel = el("select", { style: "max-width:170px;padding:3px 6px;font-size:11.5px;", title: "CSL 参考文献格式" }) as HTMLSelectElement;
  const styles = plugin?.native?.listStyles?.() || [{ id: "http://www.zotero.org/styles/apa", title: "APA 7th" }];
  for (const s of styles) {
    const o = el("option", { value: s.id }, s.title);
    if (s.id === proj.manuscript.citationStyle) o.selected = true;
    styleSel.appendChild(o);
  }
  styleSel.addEventListener("change", () => void plugin?.store?.updateManuscript?.(proj.id, { citationStyle: styleSel.value }));

  const bToc = el("button", { type: "button", class: `small-button${msTocOpen ? " active" : ""}`, title: "切换左侧章节目录大纲" }, "大纲");
  const bCite = el("button", { type: "button", class: "small-button primary" }, "引用");
  bCite.addEventListener("click", () => st.openCiteModal(ta, proj));
  const bLib = el("button", { type: "button", class: "small-button", title: "在左侧/右侧分栏打开 Zotero 文库以便浏览分类并直接引用" }, "分栏文库");
  bLib.addEventListener("click", () => {
    st.openTab({ id: "library", kind: "library", title: "Zotero 文库" }, "right");
    st.render();
  });
  const bAudit = el("button", { type: "button", class: "small-button", title: "核查正文中所有 [@citeKey] 是否与项目关联文献完整对应" }, "核查引用");
  bAudit.addEventListener("click", () => {
    const tokens = [...ta.value.matchAll(/\[\@([^\]]+)\]/g)];
    const citedKeys = new Set<string>();
    for (const m of tokens) {
      for (const part of m[1].split(/[;,]/)) {
        const clean = part.trim().replace(/^@/, "");
        if (clean) citedKeys.add(clean);
      }
    }
    const linkedMap = new Map(st.papers.map((p) => [p.citationKey, p]));
    const verified = [...citedKeys].filter((k) => linkedMap.has(k));
    const missing = [...citedKeys].filter((k) => !linkedMap.has(k));
    const uncited = st.papers.filter((p) => !citedKeys.has(p.citationKey));
    const report = [
      `终稿标题：${titleIn.value}`,
      `正文引用总次数：${tokens.length} 处（独立引用键 ${citedKeys.size} 个）`,
      `项目已关联文献：${st.papers.length} 篇`,
      "",
      `✓ 已核实匹配的引用键（${verified.length}）：`,
      verified.length ? verified.map((k) => `  • @${k} — ${linkedMap.get(k)!.title}`).join("\n") : "  （暂无）",
      "",
      `⚠ 未在项目关联文献中找到的引用键（${missing.length}）：`,
      missing.length ? missing.map((k) => `  • @${k}（请检查拼写或在「Zotero 文库」将其加入项目）`).join("\n") : "  （全部引用均已核实，零悬空引用！）",
      "",
      `○ 已关联但正文尚未引用的文献（${uncited.length}）：`,
      uncited.length ? uncited.map((p) => `  • @${p.citationKey} — ${p.title}`).join("\n") : "  （全部关联文献均已在正文引用）",
    ].join("\n");
    void modalAlert("终稿引用完整性核查报告", report);
  });
  const bRefs = el("button", { type: "button", class: "small-button verified-btn" }, "生成参考文献");
  bRefs.addEventListener("click", async () => {
    if (!st.papers.length) { st.toast("请先在「Zotero 文库」或右上角导入关联文献。"); return; }
    const bib = plugin?.native?.formatCSL?.(st.papers.map((p) => p.item), styleSel.value || proj.manuscript.citationStyle, "bibliography");
    if (!bib) return;
    const base = ta.value.replace(/\n## (参考文献|References)[\s\S]*$/i, "").trimEnd();
    ta.value = `${base}\n\n## 参考文献\n\n${bib}\n`;
    refreshMsPreviewAndStats();
    await plugin.store.updateManuscript(proj.id, { content: ta.value, citationStyle: styleSel.value });
    st.toast("已生成 CSL 参考文献表。");
  });
  const bCopyMd = el("button", { type: "button", class: "small-button" }, "复制 MD");
  bCopyMd.addEventListener("click", () => { copyText(ta.value); st.toast("已复制终稿 Markdown。"); });
  const bDocx = el("button", { type: "button", class: "small-button" }, "导出 DOCX");
  bDocx.addEventListener("click", async () => {
    try {
      const out = await plugin.store.exportManuscriptAsDocx(proj.id);
      st.toast(`已导出原生 DOCX：${out}`);
      await st.reload({ soft: true });
    } catch (err) {
      st.showError(`导出 DOCX 失败：${err}`);
    }
  });
  const bNote = el("button", { type: "button", class: "small-button", title: "幂等双向同步到同一条 Zotero 独立笔记（#Rho研究同步）" }, proj.syncedManuscriptNoteKey ? "更新 Zotero 笔记" : "同步 Zotero 笔记");
  bNote.addEventListener("click", async () => {
    if (plugin?.zotero?.syncNote) {
      const res = await plugin.zotero.syncNote(proj.id, "manuscript", titleIn.value, ta.value);
      bNote.textContent = "更新 Zotero 笔记";
      st.toast(res.updated ? `已双向更新 Zotero 终稿笔记（Key: ${res.key}）！` : `已新建并绑定 Zotero 终稿笔记（Key: ${res.key}）！`);
      await st.reload({ soft: true });
    } else {
      await createStandaloneZoteroNote(titleIn.value, ta.value);
    }
  });

  const msModeKey = `${proj.id}:__manuscript__`;
  let msViewMode = mdModeByTab.get(msModeKey) || "split";
  const msSeg = el("div", { class: "seg-group" });
  for (const [v, l] of [["read", "阅读"], ["split", "分栏"], ["edit", "编辑"]] as const) {
    const b = el("button", { type: "button", class: `seg-btn${msViewMode === v ? " active" : ""}` }, l);
    b.addEventListener("click", () => {
      msViewMode = v;
      mdModeByTab.set(msModeKey, v);
      msSeg.querySelectorAll(".seg-btn").forEach((n, idx) => n.classList.toggle("active", ["read", "split", "edit"][idx] === v));
      applyMsViewMode();
    });
    msSeg.appendChild(b);
  }

  trackBar.append(pickSel, titleIn, styleSel, msSeg, bCite, bLib, bRefs, bDocx);

  const tocRail = el("aside", { class: "ms-toc-rail", hidden: !msTocOpen });
  const splitBox = el("div", { class: "editor-split", style: "flex:1;min-width:0;" });
  splitBox.append(ta, preview);
  const stageRow = el("div", { class: "ms-stage-row" });
  stageRow.append(tocRail, splitBox);

  const applyMsViewMode = () => {
    splitBox.className = `editor-split${msViewMode === "split" ? "" : " single"}`;
    ta.hidden = msViewMode === "read";
    preview.hidden = msViewMode === "edit";
  };
  applyMsViewMode();

  const statusBar = el("div", { class: "ms-statusbar" });
  const statsLeft = el("span", {}, "");
  const statsRight = el("span", {}, proj.manuscript.trackedPath ? `3 秒磁盘双向自动同步：${proj.manuscript.trackedPath}` : "内置托管草稿 · 自动保存已开启");
  statusBar.append(statsLeft, statsRight);

  const refreshMsPreviewAndStats = () => {
    renderSafeMarkdown(preview, ta.value);
    // Rebuild TOC outline
    tocRail.textContent = "";
    tocRail.appendChild(el("div", { class: "pop-label" }, "章节大纲"));
    const lines = ta.value.split("\n");
    let offset = 0;
    let hCount = 0;
    for (const line of lines) {
      const m = /^(#{1,3})\s+(.+)$/.exec(line);
      const lineStart = offset;
      offset += line.length + 1;
      if (!m) continue;
      const hIdx = hCount++;
      const lvl = m[1].length;
      const text = m[2].trim();
      const item = el("button", { type: "button", class: "ms-toc-item", "data-level": String(lvl), title: text }, text);
      item.addEventListener("click", () => {
        ta.focus();
        ta.setSelectionRange(lineStart, lineStart + line.length);
        const beforeLines = ta.value.slice(0, lineStart).split("\n").length;
        ta.scrollTop = Math.max(0, (beforeLines - 3) * 20);
        const targetH = preview.querySelector(`[data-md-heading="${hIdx}"]`);
        targetH?.scrollIntoView?.({ behavior: "smooth", block: "start" });
      });
      tocRail.appendChild(item);
    }
    if (hCount === 0) {
      tocRail.appendChild(el("div", { style: "padding:6px 8px;font-size:11.5px;color:var(--color-meta);" }, "使用 # / ## / ### 添加章节标题后自动生成大纲。"));
    }

    // Update live word / paragraph / citation counts
    const cjk = (ta.value.match(/[\u4e00-\u9fa5]/g) || []).length;
    const enWords = (ta.value.replace(/[\u4e00-\u9fa5]/g, " ").match(/[A-Za-z0-9_]+/g) || []).length;
    const paras = ta.value.split(/\n\s*\n/).filter((p) => p.trim().length > 0).length;
    const citeMatches = [...ta.value.matchAll(/\[\@([^\]]+)\]/g)];
    statsLeft.textContent = `字词数：${cjk + enWords}（中文 ${cjk} · 英文/数字 ${enWords}） · 段落：${paras} · 文内引用 [@key]：${citeMatches.length} 处（项目关联 ${st.papers.length} 篇）`;
  };

  bToc.addEventListener("click", () => {
    msTocOpen = !msTocOpen;
    tocRail.hidden = !msTocOpen;
    bToc.classList.toggle("active", msTocOpen);
  });

  let saveTimer: number | null = null;
  const triggerSave = () => {
    refreshMsPreviewAndStats();
    if (saveTimer) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void plugin?.store?.updateManuscript?.(proj.id, { content: ta.value }), 350);
  };

  const fmtBar = buildMarkdownFormattingBar(ta, triggerSave);
  const fmtRight = el("div", { class: "row", style: "margin-left:auto;gap:4px;" });
  fmtRight.append(bToc, bAudit, bCopyMd, bNote);
  fmtBar.appendChild(fmtRight);
  body.append(trackBar, fmtBar, stageRow, statusBar);
  refreshMsPreviewAndStats();

  ta.addEventListener("input", triggerSave);

  if (proj.manuscript.trackedPath && !proj.manuscript.trackedPath.toLowerCase().endsWith(".docx")) {
    msPollTimer = window.setInterval(async () => {
      try {
        const res = await plugin?.store?.pollTrackedManuscript?.(proj.id, ta.value);
        if (res?.updatedContent !== undefined && res.updatedContent !== ta.value) {
          ta.value = res.updatedContent;
          renderSafeMarkdown(preview, ta.value);
          st.toast("终稿已自动合并外部磁盘更新。");
        } else if (res?.conflict) {
          st.toast("检测到外部磁盘重叠冲突，已保留当前草稿。");
        }
      } catch {
        // ignore poll error
      }
    }, 3000);
  }
}

// ---------- 7. Native DOCX Revision QA ----------
export function renderDocxTab(body: HTMLElement, proj: ResearchProject, st: AppState, forcedPath?: string): void {
  const plugin = getPlugin();
  body.textContent = "";
  const docxFiles = st.files.filter((f) => f.kind === "docx");
  if (forcedPath) st.activeDocxPath = forcedPath;
  if (!st.activeDocxPath && docxFiles.length) st.activeDocxPath = docxFiles[0].path;

  const bar = el("div", { class: "pane-toolbar" });
  const sel = el("select", { style: "flex:1;max-width:280px;padding:3px 6px;" }) as HTMLSelectElement;
  if (!docxFiles.length) sel.appendChild(el("option", { value: "" }, "暂无 .docx 文件"));
  else for (const f of docxFiles) {
    const o = el("option", { value: f.path }, `${f.path}（${formatBytes(f.bytes)}）`);
    if (f.path === st.activeDocxPath) o.selected = true;
    sel.appendChild(o);
  }
  sel.addEventListener("change", () => { st.activeDocxPath = sel.value || null; renderDocxTab(body, proj, st); });

  const bGen = el("button", { type: "button", class: "small-button primary" }, L("从终稿生成 .docx", "Export .docx"));
  bGen.addEventListener("click", async () => {
    await plugin?.store?.exportManuscriptAsDocx?.(proj.id);
    st.activeDocxPath = "manuscript.docx";
    st.toast(L("已生成 manuscript.docx。", "Generated manuscript.docx."));
    await st.reload();
  });
  const bDemoDocx = el("button", { type: "button", class: "small-button verified-btn" }, L("生成示例修订稿", "Sample Tracked DOCX"));
  bDemoDocx.addEventListener("click", async () => {
    await plugin?.store?.populateSampleResearchPack?.(proj.id, false);
    st.activeDocxPath = "manuscript/draft_review.docx";
    st.toast("已生成示例带修订 DOCX（含 4 处修订、1 张表格与 2 条 Word 批注）！");
    await st.reload();
  });
  bar.append(sel, bGen, bDemoDocx);
  body.appendChild(bar);

  const stage = el("div", { class: "col", style: "flex:1;overflow:auto;padding:12px 14px;" });
  body.appendChild(stage);
  if (!st.activeDocxPath) {
    stage.appendChild(el("div", { class: "empty-state" }, "请将 .docx 文件放入项目目录，或点击「生成示例修订稿」体验含真实 Track Changes、表格与批注的 Word 审阅。"));
    return;
  }

  void (async () => {
    try {
      const info: DocxInspection = await plugin.store.inspectProjectDocx(proj.id, st.activeDocxPath!);
      stage.textContent = "";

      const top = el("div", { class: "surface-card row", style: "justify-content:space-between;padding:10px 12px;" });
      top.appendChild(el("span", { style: "font-size:12px;" },
        `${st.activeDocxPath} · SHA-256: ${info.digest.slice(0, 12)} · ${info.paragraphs.length} 段 · ${info.revisions.length} 处修订 · ${info.comments.length} 条批注`,
      ));
      const tActs = el("div", { class: "row" });
      if (info.revisions.length) {
        const bAcc = el("button", { type: "button", class: "small-button verified-btn" }, "全部接受修订");
        bAcc.addEventListener("click", async () => {
          await plugin.store.saveDocxRevisionDecision(proj.id, st.activeDocxPath!, info.digest, { action: "accept", all: true });
          st.toast("已接受全部修订并存档快照。");
          await st.reload();
        });
        const bRej = el("button", { type: "button", class: "small-button danger-btn" }, "全部拒绝修订");
        bRej.addEventListener("click", async () => {
          await plugin.store.saveDocxRevisionDecision(proj.id, st.activeDocxPath!, info.digest, { action: "reject", all: true });
          st.toast("已拒绝全部修订并存档快照。");
          await st.reload();
        });
        tActs.append(bAcc, bRej);
      }
      const hist = proj.docxHistory[st.activeDocxPath!] || [];
      if (hist.length) {
        const hSel = el("select", { style: "padding:3px 6px;font-size:11.5px;" }) as HTMLSelectElement;
        hSel.appendChild(el("option", { value: "" }, `版本快照（${hist.length}）`));
        for (const v of hist) hSel.appendChild(el("option", { value: v.id }, `${v.createdAt.slice(5, 16).replace("T", " ")} · ${v.summary}`));
        hSel.addEventListener("change", async () => {
          if (!hSel.value) return;
          const ok = await modalConfirm({ title: "回滚 DOCX 快照", message: "确定将文档恢复到所选版本快照吗？", confirmLabel: "回滚" });
          if (!ok) { hSel.value = ""; return; }
          await plugin.store.restoreDocxVersion(proj.id, st.activeDocxPath!, hSel.value);
          st.toast("已恢复 DOCX 版本快照。");
          await st.reload();
        });
        tActs.appendChild(hSel);
      }
      top.appendChild(tActs);
      stage.appendChild(top);

      const grid = el("div", { class: "grid-2" });
      const docCard = el("div", { class: "surface-card col", style: "max-height:460px;overflow-y:auto;" });
      docCard.appendChild(el("strong", { style: "font-size:12.5px;" }, "正文与修订预览（点击任意段落添加 Word 批注）"));
      for (const p of info.paragraphs) {
        const pe = el("div", { class: "docx-para" });
        for (const seg of p.segments) {
          if (seg.kind === "ins") pe.appendChild(el("span", { class: "docx-ins", title: `插入 · ${seg.author}` }, seg.text));
          else if (seg.kind === "del") pe.appendChild(el("span", { class: "docx-del", title: `删除 · ${seg.author}` }, seg.text));
          else pe.appendChild(document.createTextNode(seg.text));
        }
        if (p.commentIds?.length) {
          pe.appendChild(el("span", { class: "pill pill-warn", style: "margin-left:6px;font-size:10px;" }, `批注 #${p.commentIds.join(", #")}`));
        }
        pe.addEventListener("click", async () => {
          const text = await modalPrompt(`添加 Word 批注（第 ${p.index + 1} 段）`, "批注内容", "", "例如：请核实此处样本量分母");
          if (!text) return;
          await plugin.store.saveDocxComment(proj.id, st.activeDocxPath!, info.digest, {
            paragraphIndex: p.index,
            author: "审阅者",
            text,
          });
          st.toast("已写入 Word 批注并存档快照。");
          await st.reload();
        });
        docCard.appendChild(pe);
      }

      const sideCard = el("div", { class: "surface-card col", style: "max-height:460px;overflow-y:auto;" });
      sideCard.appendChild(el("strong", { style: "font-size:12.5px;" }, `修订项（${info.revisions.length}）`));
      for (const rev of info.revisions) {
        const rc = el("div", { class: "clip-card" });
        rc.append(
          el("div", { style: "font-size:11px;color:var(--color-meta);" }, `${rev.kind === "ins" ? "插入" : "删除"} · ${rev.author} · 第 ${rev.paragraphIndex + 1} 段`),
          el("div", { class: rev.kind === "ins" ? "docx-ins" : "docx-del" }, rev.text),
        );
        const rr = el("div", { class: "row" });
        const a1 = el("button", { type: "button", class: "small-button verified-btn" }, "接受");
        a1.addEventListener("click", async () => {
          await plugin.store.saveDocxRevisionDecision(proj.id, st.activeDocxPath!, info.digest, { action: "accept", revisionId: rev.id });
          await st.reload();
        });
        const a2 = el("button", { type: "button", class: "small-button danger-btn" }, "拒绝");
        a2.addEventListener("click", async () => {
          await plugin.store.saveDocxRevisionDecision(proj.id, st.activeDocxPath!, info.digest, { action: "reject", revisionId: rev.id });
          await st.reload();
        });
        rr.append(a1, a2);
        rc.appendChild(rr);
        sideCard.appendChild(rc);
      }
      sideCard.appendChild(el("strong", { style: "font-size:12.5px;margin-top:8px;" }, `Word 批注（${info.comments.length}）`));
      for (const c of info.comments) {
        const cc = el("div", { class: "clip-card" });
        cc.append(el("strong", { style: "font-size:11.5px;" }, `#${c.id} · ${c.author}`), el("div", {}, c.text));
        sideCard.appendChild(cc);
      }
      grid.append(docCard, sideCard);
      stage.appendChild(grid);

      if (info.tables?.length) {
        for (let ti = 0; ti < info.tables.length; ti++) {
          const rows = info.tables[ti];
          const tc = el("div", { class: "surface-card col", style: "padding:10px 12px;" });
          tc.appendChild(el("strong", { style: "font-size:12.5px;" }, `Word 内嵌表格 ${ti + 1}（${rows.length} 行）`));
          const tw = el("div", { class: "data-table-wrap", style: "border:1px solid var(--color-divider);border-radius:7px;" });
          const ht = el("table", { class: "data-table" });
          const tb = el("tbody");
          rows.forEach((r, rIdx) => {
            const tr = el("tr");
            r.forEach((cell) => tr.appendChild(el(rIdx === 0 ? "th" : "td", {}, cell)));
            tb.appendChild(tr);
          });
          ht.appendChild(tb);
          tw.appendChild(ht);
          tc.appendChild(tw);
          stage.appendChild(tc);
        }
      }
    } catch (err) {
      stage.appendChild(el("div", { class: "empty-state" }, `解析 DOCX 失败：${err}`));
    }
  })();
}

// ---------- 8. Media Image Annotator (exact 08_rich_studio.png!) ----------
export function renderMediaTab(body: HTMLElement, proj: ResearchProject, st: AppState, forcedPath?: string): void {
  const plugin = getPlugin();
  body.textContent = "";
  const imgs = st.files.filter((f) => f.kind === "image");
  if (forcedPath) st.activeMediaPath = forcedPath;
  if (!st.activeMediaPath && imgs.length) st.activeMediaPath = imgs[0].path;

  const bar = el("div", { class: "pane-toolbar" });
  bar.append(el("span", { class: "pill" }, "静态图 · 未绑定行"));
  const sel = el("select", { style: "max-width:240px;padding:3px 6px;" }) as HTMLSelectElement;
  if (!imgs.length) sel.appendChild(el("option", { value: "" }, "暂无 PNG/JPG/SVG 图片"));
  else for (const f of imgs) {
    const o = el("option", { value: f.path }, f.path);
    if (f.path === st.activeMediaPath) o.selected = true;
    sel.appendChild(o);
  }
  sel.addEventListener("change", () => { st.activeMediaPath = sel.value || null; renderMediaTab(body, proj, st); });
  const zoomSeg = el("div", { class: "seg-group" });
  const bFit = el("button", { type: "button", class: `seg-btn${!mediaActualSize ? " active" : ""}` }, L("适应", "Fit"));
  const b100 = el("button", { type: "button", class: `seg-btn${mediaActualSize ? " active" : ""}` }, "100%");
  bFit.addEventListener("click", () => { mediaActualSize = false; renderMediaTab(body, proj, st); });
  b100.addEventListener("click", () => { mediaActualSize = true; renderMediaTab(body, proj, st); });
  zoomSeg.append(bFit, b100);

  const bAiFullFig = el("button", { type: "button", class: "small-button verified-btn" }, L("✨ AI 解读整图", "✨ Ask AI about Figure"));
  bAiFullFig.addEventListener("click", () => {
    if (!st.activeMediaPath) return;
    const relatedRun = (proj.runs || []).find((r) => (r.plots || []).includes(st.activeMediaPath!));
    const detail = [
      `Figure file: ${st.activeMediaPath}`,
      relatedRun ? `Produced by [${relatedRun.kind.toUpperCase()}] run:\n${relatedRun.codeOrCmd.slice(0, 600)}\nStdout:\n${relatedRun.stdout.slice(0, 800)}` : "Source: project figures directory",
      `Existing region annotations: ${proj.mediaAnnotations.filter((a) => a.filePath === st.activeMediaPath).map((a) => `${a.label} (${a.x}%,${a.y}% ${a.w}%x${a.h}%): ${a.comment}`).join("; ") || "none"}`,
    ].join("\n\n");
    st.pinAnalysisContext(
      { kind: "figure", title: st.activeMediaPath.split("/").pop() || st.activeMediaPath, filePath: st.activeMediaPath, detail },
      { openAgent: true, prefillPrompt: L(`请逐部分解读结果图 ${st.activeMediaPath}（说明坐标轴、分组对比、显著性特征以及可直接写入论文 Results 段的表述）：`, `Interpret figure ${st.activeMediaPath} (axes, group contrasts, key patterns, and Results-section wording):`) },
    );
  });

  bar.append(sel, el("span", { class: "lead" }), zoomSeg, bAiFullFig, el("span", { style: "font-size:11.5px;color:var(--color-meta);" }, L("拖拽框选局部放大或点击添加便签", "Drag to crop/zoom a region or click to annotate")));
  body.appendChild(bar);

  if (!st.activeMediaPath) {
    const emp = el("div", { class: "empty-state" });
    emp.appendChild(el("span", {}, L("将 PNG/SVG/JPG 结果图放入项目目录，或在笔记本/脚本中运行绘图代码后即可在此放大框选并送 AI 解读。", "Add PNG/SVG/JPG figures or run R/Python plots to inspect regions and ask AI.")));
    const bLd = el("button", { type: "button", class: "small-button primary" }, L("加载示例图表（含批注）", "Load Sample Figures"));
    bLd.addEventListener("click", async () => {
      await plugin?.store?.populateSampleResearchPack?.(proj.id, false);
      st.activeMediaPath = "figures/fig1_diagnostic_pathway.svg";
      await st.reload();
    });
    emp.appendChild(bLd);
    body.appendChild(emp);
    return;
  }

  const wrap = el("div", { class: "media-scroll" });
  const left = el("div", { class: "media-canvas-wrap" });
  const stage = el("div", { class: `media-stage${mediaActualSize ? " actual" : ""}`, style: "user-select:none;cursor:crosshair;" });
  const img = el("img", { alt: st.activeMediaPath, draggable: "false" }) as HTMLImageElement;
  stage.appendChild(img);

  let loadedImgUrl = "";
  const cropSlot = el("div", { class: "col", style: "gap:6px;" });

  const renderCropCard = () => {
    cropSlot.textContent = "";
    const reg = focusedMediaRegion && focusedMediaRegion.filePath === st.activeMediaPath ? focusedMediaRegion : null;
    if (!reg) return;
    const card = el("div", { class: "inspector-card" });
    card.appendChild(el("strong", { style: "font-size:12.5px;color:var(--color-accent-strong);" },
      L(`⌖ 局部放大预览：${reg.label}（${reg.x}%, ${reg.y}% · ${reg.w}%×${reg.h}%）`, `⌖ Cropped Focus: ${reg.label} (${reg.x}%, ${reg.y}% · ${reg.w}%×${reg.h}%)`),
    ));
    if (loadedImgUrl) {
      const scaleX = Math.max(100, Math.round(10000 / Math.max(8, reg.w)));
      const posX = reg.w >= 100 ? 0 : Math.round((reg.x / (100 - reg.w)) * 100);
      const posY = reg.h >= 100 ? 0 : Math.round((reg.y / (100 - reg.h)) * 100);
      const cropBox = el("div", {
        class: "media-crop-preview",
        style: `background-image:url("${loadedImgUrl}");background-size:${scaleX}% auto;background-position:${posX}% ${posY}%;`,
      });
      card.appendChild(cropBox);
    }
    const cActs = el("div", { class: "row", style: "gap:5px;" });
    const bAiReg = el("button", { type: "button", class: "small-button verified-btn" }, L("✨ AI 解读此局部区域", "✨ Ask AI about Region"));
    bAiReg.addEventListener("click", () => {
      const relatedRun = (proj.runs || []).find((r) => (r.plots || []).includes(st.activeMediaPath!));
      const detail = [
        `Figure: ${reg.filePath}`,
        `Selected Region: "${reg.label}" at left=${reg.x}%, top=${reg.y}%, width=${reg.w}%, height=${reg.h}%`,
        relatedRun ? `Source script stdout:\n${relatedRun.stdout.slice(0, 800)}` : "",
      ].filter(Boolean).join("\n");
      st.pinAnalysisContext(
        { kind: "region", title: `${reg.label} (${reg.filePath.split("/").pop()})`, filePath: reg.filePath, detail },
        { openAgent: true, prefillPrompt: L(`请重点分析图 ${reg.filePath} 中我框选的局部区域「${reg.label}」（位于左 ${reg.x}%、上 ${reg.y}%，宽 ${reg.w}%×高 ${reg.h}%）对应的内容与统计意义：`, `Analyze the cropped region "${reg.label}" (${reg.x}%, ${reg.y}%, ${reg.w}%x${reg.h}%) in ${reg.filePath}:`) },
      );
    });
    const bSavePin = el("button", { type: "button", class: "small-button" }, L("保存为区域便签", "Save Note"));
    bSavePin.addEventListener("click", async () => {
      const res = await modalForm({
        title: L("保存框选区域便签", "Save Region Note"),
        fields: [
          { key: "label", label: L("区域标签", "Region Label"), defaultValue: reg.label, required: true },
          { key: "comment", label: L("批注说明", "Comment"), type: "textarea", placeholder: L("记录你关注的指标或审阅问题…", "Note what you want to verify…") },
        ],
        submitLabel: L("保存", "Save"),
      });
      if (!res) return;
      await plugin?.store?.addMediaAnnotation?.(proj.id, { filePath: reg.filePath, x: reg.x, y: reg.y, w: reg.w, h: reg.h, label: res.label.trim(), comment: res.comment.trim() });
      await st.reload();
    });
    const bClrReg = el("button", { type: "button", class: "small-button" }, L("清除框选", "Clear"));
    bClrReg.addEventListener("click", () => { focusedMediaRegion = null; renderCropCard(); });
    cActs.append(bAiReg, bSavePin, bClrReg);
    card.appendChild(cActs);
    cropSlot.appendChild(card);
  };

  void plugin?.store?.readProjectBinaryFile?.(proj.id, st.activeMediaPath).then(({ bytes }: { bytes: Uint8Array }) => {
    const ext = st.activeMediaPath!.split(".").pop()?.toLowerCase();
    const mime = ext === "svg" ? "image/svg+xml" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "image/png";
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    loadedImgUrl = URL.createObjectURL(new Blob([copy], { type: mime }));
    img.src = loadedImgUrl;
    renderCropCard();
  });

  const anns = proj.mediaAnnotations.filter((a) => a.filePath === st.activeMediaPath);
  for (const a of anns) {
    const boxEl = el("div", {
      class: "media-box",
      "data-status": a.status,
      title: `${a.label}：${a.comment}`,
      style: `left:${a.x}%;top:${a.y}%;width:${a.w}%;height:${a.h}%;cursor:pointer;`,
    });
    boxEl.addEventListener("click", (ev) => {
      ev.stopPropagation();
      focusedMediaRegion = { filePath: st.activeMediaPath!, x: a.x, y: a.y, w: a.w, h: a.h, label: a.label };
      renderCropCard();
    });
    stage.appendChild(boxEl);
  }

  // Drag-to-box region selection (and quick click fallback)
  let dragStart: { x: number; y: number } | null = null;
  let dragRectEl: HTMLElement | null = null;
  stage.addEventListener("pointerdown", (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.max(0, Math.min(100, ((ev.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0, Math.min(100, ((ev.clientY - rect.top) / rect.height) * 100));
    dragStart = { x, y };
    dragRectEl = el("div", { class: "media-drag-rect", style: `left:${x}%;top:${y}%;width:0%;height:0%;` });
    stage.appendChild(dragRectEl);
    stage.setPointerCapture?.(ev.pointerId);
  });
  stage.addEventListener("pointermove", (ev: PointerEvent) => {
    if (!dragStart || !dragRectEl) return;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const curX = Math.max(0, Math.min(100, ((ev.clientX - rect.left) / rect.width) * 100));
    const curY = Math.max(0, Math.min(100, ((ev.clientY - rect.top) / rect.height) * 100));
    const leftPct = Math.min(dragStart.x, curX);
    const topPct = Math.min(dragStart.y, curY);
    dragRectEl.style.left = `${leftPct}%`;
    dragRectEl.style.top = `${topPct}%`;
    dragRectEl.style.width = `${Math.abs(curX - dragStart.x)}%`;
    dragRectEl.style.height = `${Math.abs(curY - dragStart.y)}%`;
  });
  stage.addEventListener("pointerup", (ev: PointerEvent) => {
    if (!dragStart) return;
    const rect = img.getBoundingClientRect();
    const curX = rect.width ? Math.max(0, Math.min(100, ((ev.clientX - rect.left) / rect.width) * 100)) : dragStart.x;
    const curY = rect.height ? Math.max(0, Math.min(100, ((ev.clientY - rect.top) / rect.height) * 100)) : dragStart.y;
    const dx = Math.abs(curX - dragStart.x);
    const dy = Math.abs(curY - dragStart.y);
    const x = Math.round(dx < 3 && dy < 3 ? Math.max(0, Math.min(82, dragStart.x - 8)) : Math.min(dragStart.x, curX));
    const y = Math.round(dx < 3 && dy < 3 ? Math.max(0, Math.min(82, dragStart.y - 7)) : Math.min(dragStart.y, curY));
    const w = Math.max(8, Math.round(dx < 3 && dy < 3 ? 20 : dx));
    const h = Math.max(8, Math.round(dx < 3 && dy < 3 ? 18 : dy));
    dragStart = null;
    dragRectEl?.remove();
    dragRectEl = null;
    focusedMediaRegion = {
      filePath: st.activeMediaPath!,
      x,
      y,
      w: Math.min(100 - x, w),
      h: Math.min(100 - y, h),
      label: L("已框选局部区域", "Selected Region"),
    };
    renderCropCard();
    st.toast(L("已框选局部区域，可在右侧放大查看或一键送 AI 解读。", "Region selected — zoom or send to AI on the right."));
  });
  left.appendChild(stage);

  const right = el("div", { class: "surface-card col", style: "align-self:start;gap:10px;" });
  right.appendChild(cropSlot);
  right.appendChild(el("strong", { style: "font-size:13px;" }, L(`区域批注线程（${anns.length}）`, `Region Annotations (${anns.length})`)));
  if (!anns.length) {
    right.appendChild(el("span", { style: "font-size:12px;color:var(--color-meta);" }, L("在左侧图片上拖拽框选或单击任意区域，即可局部放大查看并一键让 AI 解读。", "Drag a box or click anywhere on the image to zoom in and ask AI.")));
  } else {
    for (const a of anns) {
      const box = el("div", { class: "clip-card" });
      const top = el("div", { class: "row", style: "justify-content:space-between;" });
      top.append(el("strong", {}, a.label), el("span", { class: `pill ${a.status === "accepted" ? "pill-ok" : "pill-warn"}` }, mediaStatusLabel(a.status)));
      box.appendChild(top);
      if (a.comment) box.appendChild(el("div", {}, a.comment));
      for (const r of a.replies) {
        box.appendChild(el("div", { style: "font-size:11.5px;padding-left:8px;border-left:2px solid var(--color-hairline-strong);" }, `${r.author}：${r.text}`));
      }
      const br = el("div", { class: "row" });
      const bZoomA = el("button", { type: "button", class: "small-button" }, L("放大", "Zoom"));
      bZoomA.addEventListener("click", () => {
        focusedMediaRegion = { filePath: st.activeMediaPath!, x: a.x, y: a.y, w: a.w, h: a.h, label: a.label };
        renderCropCard();
      });
      const bAiA = el("button", { type: "button", class: "small-button verified-btn" }, L("✨ AI 解读", "✨ Ask AI"));
      bAiA.addEventListener("click", () => {
        st.pinAnalysisContext(
          { kind: "region", title: `${a.label} (${a.filePath.split("/").pop()})`, filePath: a.filePath, detail: `Region "${a.label}" (${a.x}%, ${a.y}%, ${a.w}%x${a.h}%) in ${a.filePath}\nComment: ${a.comment}\nReplies: ${a.replies.map((r) => `${r.author}: ${r.text}`).join(" | ")}` },
          { openAgent: true, prefillPrompt: L(`请解读图片 ${a.filePath} 的「${a.label}」区域：${a.comment || "说明此区域内容与统计含义"}`, `Explain region "${a.label}" in ${a.filePath}: ${a.comment || ""}`) },
        );
      });
      const bRep = el("button", { type: "button", class: "small-button" }, L("回复", "Reply"));
      bRep.addEventListener("click", async () => {
        const txt = await modalPrompt(L("回复批注", "Reply"), L("回复内容", "Reply"), "", L("输入回复…", "Enter reply…"));
        if (!txt) return;
        await plugin?.store?.replyMediaAnnotation?.(proj.id, a.id, L("审阅者", "Reviewer"), txt);
        await st.reload();
      });
      const bAcc = el("button", { type: "button", class: "small-button verified-btn" }, L("接纳", "Accept"));
      bAcc.addEventListener("click", async () => { await plugin?.store?.decideMediaAnnotation?.(proj.id, a.id, "accepted"); await st.reload(); });
      const bRes = el("button", { type: "button", class: "small-button" }, L("已解决", "Resolve"));
      bRes.addEventListener("click", async () => { await plugin?.store?.decideMediaAnnotation?.(proj.id, a.id, "resolved"); await st.reload(); });
      br.append(bZoomA, bAiA, bRep, bAcc, bRes);
      box.appendChild(br);
      right.appendChild(box);
    }
  }
  renderCropCard();
  wrap.append(left, right);
  body.appendChild(wrap);
}

// ---------- 9. Editable Comparison Matrix ----------
export function renderMatrixTab(body: HTMLElement, proj: ResearchProject, st: AppState): void {
  const plugin = getPlugin();
  body.textContent = "";

  const bar = el("div", { class: "pane-toolbar" });
  bar.appendChild(el("strong", { class: "lead" }, L(`文献对比提取矩阵（${st.papers.length}）`, `Literature Comparison Matrix (${st.papers.length})`)));

  const bAutoFill = el("button", {
    type: "button",
    class: "small-button verified-btn",
    title: L("零网络离线解析每篇关联文献的 PDF 全文、摘要与批注，自动填充所有空白单元格（不覆盖已填内容）", "Offline extract empty matrix cells from PDF full text, abstract, and annotations"),
  }, L("⚡ 自动提取空白项", "⚡ Auto-Extract"));
  bAutoFill.addEventListener("click", async () => {
    if (!st.papers.length) { st.toast("请先将 Zotero 文献加入当前项目。"); return; }
    bAutoFill.disabled = true;
    bAutoFill.textContent = "正在解析全文…";
    try {
      let filled = 0;
      for (const p of st.papers) {
        const ft = (await plugin?.zotero?.extractFullText?.(p.key, 20)) || { text: p.abstractNote || "" };
        const anns = st.evidence.filter((e) => e.itemKey === p.key).map((e) => `${e.text} ${e.comment}`).join("\n");
        const extracted = plugin?.zotero?.extractHeuristicMatrixFields?.({
          title: p.title,
          abstractNote: p.abstractNote,
          fullText: ft.text || "",
          annotationsText: anns,
          columns: proj.matrixColumns,
        }) || {};
        for (const col of proj.matrixColumns) {
          const cur = proj.matrixCells[p.key]?.[col] || "";
          const next = String(extracted[col] || "").trim();
          if (!cur.trim() && next) {
            await plugin?.store?.setMatrixCell?.(proj.id, p.key, col, next);
            filled++;
          }
        }
      }
      st.toast(filled > 0 ? `已从全文与摘要自动提取 ${filled} 个矩阵单元格！` : "当前矩阵无空白项，或文献暂无可提取字段。");
      await st.reload();
    } catch (err) {
      st.showError(`自动提取失败：${err}`);
    } finally {
      bAutoFill.disabled = false;
      bAutoFill.textContent = "⚡ 自动提取空白项";
    }
  });

  const bAiFill = el("button", {
    type: "button",
    class: "small-button",
    title: "调用已配置的 AI 模型逐篇阅读全文并结构化抽取对比矩阵",
  }, "✨ AI 深度提取");
  bAiFill.addEventListener("click", async () => {
    if (!st.papers.length) { st.toast("请先将 Zotero 文献加入当前项目。"); return; }
    const cfg = plugin?.native?.getSettings?.();
    if (!cfg?.aiEnabled) {
      st.toast("AI 接口未开启，已自动为您切换为离线「全文+规则」智能提取！");
      bAutoFill.click();
      return;
    }
    bAiFill.disabled = true;
    bAiFill.textContent = "AI 提取中…";
    try {
      let filled = 0;
      for (const p of st.papers) {
        const ft = (await plugin?.zotero?.extractFullText?.(p.key, 15)) || { text: p.abstractNote || "" };
        const prompt = `请根据以下医学/学术文献信息，严格以 JSON 对象返回以下列名的简明中文提取结果（每项不超过 80 字）：${JSON.stringify(proj.matrixColumns)}。\n标题：${p.title}\n摘要：${p.abstractNote}\n正文前文：${(ft.text || "").slice(0, 4000)}`;
        const raw = await plugin.native.callAi([{ role: "user", content: prompt }]);
        const jsonMatch = /\{[\s\S]*\}/.exec(raw || "");
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          for (const col of proj.matrixColumns) {
            if (parsed[col] && String(parsed[col]).trim()) {
              await plugin.store.setMatrixCell(proj.id, p.key, col, String(parsed[col]).trim());
              filled++;
            }
          }
        }
      }
      st.toast(`AI 深度提取完成，已更新 ${filled} 个单元格！`);
      await st.reload();
    } catch (err) {
      st.showError(`AI 提取失败：${err}`);
    } finally {
      bAiFill.disabled = false;
      bAiFill.textContent = "✨ AI 深度提取";
    }
  });

  const bTagAll = el("button", {
    type: "button",
    class: "small-button",
    title: "为当前项目所有已关联文献在 Zotero 中批量打上项目标签，方便在 Zotero 原生标签筛选器中一键过滤",
  }, "批量打标签");
  bTagAll.addEventListener("click", async () => {
    if (!st.papers.length) { st.toast("当前项目暂无已关联文献。"); return; }
    const tag = await modalPrompt("为关联文献批量打 Zotero 标签", "Zotero 标签名称", `Rho:${proj.name.slice(0, 20)}`);
    if (!tag) return;
    const cnt = (await plugin?.zotero?.batchTagItems?.(st.papers.map((p) => p.key), tag)) ?? 0;
    st.toast(`已在 Zotero 中为 ${cnt} 篇关联文献打上标签「${tag}」！`);
    await st.reload({ soft: true });
  });

  const bAddCol = el("button", { type: "button", class: "small-button primary" }, "+ 添加列");
  bAddCol.addEventListener("click", async () => {
    const col = await modalPrompt("添加对比列", "列名", "", "例如：效应量 / 偏倚风险");
    if (!col) return;
    await plugin?.store?.addMatrixColumn?.(proj.id, col);
    await st.reload();
  });
  const buildData = () => ({
    headers: ["引用键", "年份", "标题", "DOI/PMID", ...proj.matrixColumns],
    rows: st.papers.map((p) => [`@${p.citationKey}`, p.year, p.title, p.DOI || p.PMID || "", ...proj.matrixColumns.map((c) => proj.matrixCells[p.key]?.[c] || "")]),
  });
  const bCsv = el("button", { type: "button", class: "small-button" }, "复制 CSV");
  bCsv.addEventListener("click", () => { const d = buildData(); copyText(buildMatrixCSV(d.headers, d.rows)); st.toast("已复制 CSV。"); });
  const bSave = el("button", { type: "button", class: "small-button verified-btn" }, "保存为 matrix.csv");
  bSave.addEventListener("click", async () => {
    const d = buildData();
    await plugin?.store?.writeProjectTextFile?.(proj.id, "matrix.csv", buildMatrixCSV(d.headers, d.rows), { summary: "导出文献对比矩阵" });
    st.toast("已保存 matrix.csv。");
    await st.reload({ soft: true });
  });
  const bMd = el("button", { type: "button", class: "small-button" }, "复制 MD 表格");
  bMd.addEventListener("click", () => { const d = buildData(); copyText(buildMatrixMarkdown(d.headers, d.rows)); st.toast("已复制 Markdown 表格。"); });
  bar.append(bAutoFill, bAiFill, bTagAll, bAddCol, bCsv, bSave, bMd);
  body.appendChild(bar);

  if (!st.papers.length) {
    body.appendChild(el("div", { class: "empty-state" }, "请先在右上角点击「导入文献」将 Zotero 条目加入当前项目。"));
    return;
  }

  const wrap = el("div", { class: "data-table-wrap" });
  const tbl = el("table", { class: "data-table" });
  const thead = el("thead");
  const htr = el("tr");
  htr.append(el("th", {}, "文献"), el("th", {}, "年份"));
  for (const col of proj.matrixColumns) {
    const th = el("th");
    th.append(document.createTextNode(`${col} `));
    const rm = el("button", { type: "button", class: "ghost-btn", style: "min-height:18px;padding:0 4px;font-size:12px;" }, "×");
    rm.addEventListener("click", async () => { await plugin?.store?.removeMatrixColumn?.(proj.id, col); await st.reload(); });
    th.appendChild(rm);
    htr.appendChild(th);
  }
  thead.appendChild(htr);
  tbl.appendChild(thead);

  const tb = el("tbody");
  for (const p of st.papers) {
    const tr = el("tr");
    const tdP = el("td", { style: "min-width:190px;max-width:240px;" });
    tdP.append(el("div", { style: "font-weight:600;margin-bottom:3px;" }, p.title), el("span", { class: "pill pill-accent" }, `@${p.citationKey}`));
    tr.append(tdP, el("td", {}, p.year || "—"));
    for (const col of proj.matrixColumns) {
      const td = el("td");
      const ta = el("textarea", { style: "width:100%;min-width:130px;min-height:46px;border-color:transparent;background:transparent;padding:3px;" }) as HTMLTextAreaElement;
      ta.value = proj.matrixCells[p.key]?.[col] || "";
      ta.addEventListener("change", () => void plugin?.store?.setMatrixCell?.(proj.id, p.key, col, ta.value));
      td.appendChild(ta);
      tr.appendChild(td);
    }
    tb.appendChild(tr);
  }
  tbl.appendChild(tb);
  wrap.appendChild(tbl);
  body.appendChild(wrap);
}
