import {
  AppState,
  el,
  getPlugin,
  projectHue,
  shortFolderLabel,
} from "../context";
import { L, relativeTimeLabel } from "../i18n";
import { icon } from "../icons";
import { modalConfirm, modalForm, modalPrompt } from "../modal";

let homeQuery = "";

export async function triggerCreateProject(st: AppState): Promise<void> {
  const plugin = getPlugin();
  if (!plugin?.store) {
    st.showError(L("未连接到插件存储服务，请重启 Zotero 后重试。", "Plugin storage service unavailable. Please restart Zotero."));
    return;
  }
  const res = await modalForm({
    title: L("新建研究项目", "New Research Project"),
    fields: [
      { key: "name", label: L("项目名称", "Project Name"), placeholder: L("例如：鼻咽淋巴瘤临床回顾分析", "e.g., Sepsis Lactate Cohort Study"), required: true },
      { key: "desc", label: L("项目简介（可选）", "Description (optional)"), placeholder: L("简述研究主题与数据来源", "Brief overview of study topic and data sources") },
      { key: "samples", label: L("同时加载完整示例研究文件包（CSV v1/v2、R/Py/JS、SVG 图表、带修订 DOCX）", "Include full sample research pack (CSV v1/v2, R/Py/JS, SVG, tracked DOCX)"), type: "checkbox", defaultValue: "true" },
    ],
    submitLabel: L("创建项目", "Create Project"),
  });
  if (!res) return;
  try {
    await plugin.store.createProject(res.name.trim(), res.desc.trim(), [], "", res.samples === "true");
    st.toast(L(`已创建项目「${res.name.trim()}」并同步至 Rho-research 目录树`, `Created "${res.name.trim()}" & synced to Rho-research tree`));
    st.setRoute("overview");
    await st.reload();
  } catch (err) {
    st.showError(L(`创建项目失败：${err}`, `Failed to create project: ${err}`));
  }
}

export async function triggerOpenFolderProject(st: AppState): Promise<void> {
  const plugin = getPlugin();
  if (!plugin?.actions?.pickFolder) {
    st.showError(L("当前环境不支持打开本地文件夹对话框。", "Folder picker is unavailable in this environment."));
    return;
  }
  const dir = await plugin.actions.pickFolder(L("选择本地文件夹作为研究项目", "Select Local Folder as Project"));
  if (!dir) return;
  const parts = dir.replace(/\\/g, "/").split("/").filter(Boolean);
  const defName = parts[parts.length - 1] || L("本地研究项目", "Local Research Project");
  const name = await modalPrompt(L("从本地文件夹创建项目", "Create Project from Folder"), L("项目名称", "Project Name"), defName);
  if (!name) return;
  try {
    await plugin.store.createProject(name, L(`本地目录：${dir}`, `Local folder: ${dir}`), [], dir);
    st.toast(L(`已打开项目「${name}」`, `Opened project "${name}"`));
    st.setRoute("overview");
    await st.reload();
  } catch (err) {
    st.showError(L(`打开文件夹失败：${err}`, `Failed to open folder: ${err}`));
  }
}

export function renderHomeView(stage: HTMLElement, st: AppState): void {
  stage.textContent = "";
  const scroll = el("div", { class: "home-scroll" });
  const col = el("div", { class: "home-column" });

  const header = el("div", { class: "home-header" });
  header.appendChild(el("h1", {}, L("你的项目", "Your Projects")));
  const actions = el("div", { class: "home-actions" });
  const openBtn = el("button", { type: "button" });
  openBtn.append(icon("folder", 15), document.createTextNode(L("打开文件夹…", "Open Folder…")));
  openBtn.addEventListener("click", () => void triggerOpenFolderProject(st));
  const newBtn = el("button", { type: "button", class: "primary" });
  newBtn.append(icon("plus", 15, 2), document.createTextNode(L("新建项目", "New Project")));
  newBtn.addEventListener("click", () => void triggerCreateProject(st));
  actions.append(openBtn, newBtn);
  header.appendChild(actions);
  col.appendChild(header);

  const searchWrap = el("div", { class: "search-field" });
  const searchInp = el("input", { type: "search", placeholder: L("查找项目…", "Filter projects…"), "aria-label": L("查找项目", "Filter projects") }) as HTMLInputElement;
  searchInp.value = homeQuery;
  searchWrap.append(icon("search", 15), searchInp);
  col.appendChild(searchWrap);

  const listWrap = el("div", { class: "home-list", role: "group", "aria-label": L("项目列表", "Project list") });
  col.appendChild(listWrap);

  const drawList = () => {
    listWrap.textContent = "";
    const projects = [...(st.ws?.projects || [])]
      .filter((p) => !homeQuery.trim() || p.name.toLowerCase().includes(homeQuery.trim().toLowerCase()))
      .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));

    if (!projects.length) {
      const empty = el("div", { class: "empty-state" });
      empty.append(
        el("div", { class: "empty-symbol" }),
        el("strong", {}, homeQuery.trim() ? L(`没有匹配「${homeQuery.trim()}」的项目`, `No projects matching "${homeQuery.trim()}"`) : L("还没有项目", "No projects yet")),
        el("span", {}, L("点击「新建项目」或「打开文件夹…」开始研究。", 'Click "New Project" or "Open Folder…" to start.')),
      );
      empty.querySelector(".empty-symbol")!.appendChild(icon("folder-plus", 22));
      listWrap.appendChild(empty);
      return;
    }

    const plugin = getPlugin();
    for (const p of projects) {
      const line = el("div", { class: "project-row-line" });
      const btn = el("button", { type: "button", class: "project-row" });
      const sym = el("span", { class: `project-symbol ${projectHue(p.id + p.name)}` });
      sym.appendChild(icon("folder", 19));
      const nm = el("span", { class: "project-row-name" });
      const brCount = p.branches.filter((b) => b.status !== "trashed").length;
      nm.append(
        el("strong", {}, p.name),
        el("small", {}, L(
          `${shortFolderLabel(p)} · ${p.itemKeys.length} 篇文献 · ${brCount} 条分支`,
          `${shortFolderLabel(p)} · ${p.itemKeys.length} papers · ${brCount} branches`,
        )),
      );
      const tm = el("span", { class: "project-row-time" }, relativeTimeLabel(p.updatedAt));
      btn.append(sym, nm, tm, icon("chevron", 15));
      btn.addEventListener("click", async () => {
        try {
          await plugin?.store?.setActiveProject?.(p.id);
          st.activeBranchId = null;
          st.activeDocxPath = null;
          st.activeMediaPath = null;
          st.activeTablePath = null;
          st.setRoute("overview");
          await st.reload();
        } catch (err) {
          st.showError(L(`切换项目失败：${err}`, `Failed to switch project: ${err}`));
        }
      });

      const rm = el("button", { type: "button", class: "icon-button project-row-rm", title: L("从列表移除项目（不删除 Zotero 文献）", "Remove project (never deletes Zotero items)") });
      rm.appendChild(icon("close", 14));
      rm.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        if ((st.ws?.projects.length || 0) <= 1) { st.toast(L("至少需保留一个项目。", "At least one project must remain.")); return; }
        const ok = await modalConfirm({
          title: L("删除项目", "Delete Project"),
          message: L(
            `确定删除项目「${p.name}」吗？\n不会删除 Zotero 文库中的任何文献或附件。`,
            `Delete project "${p.name}"?\nNo items or attachments in your Zotero library will be deleted.`,
          ),
          confirmLabel: L("删除项目", "Delete"),
          danger: true,
        });
        if (!ok) return;
        try {
          await plugin?.store?.deleteProject?.(p.id);
          st.toast(L(`已删除项目「${p.name}」`, `Deleted project "${p.name}"`));
          await st.reload();
        } catch (err) {
          st.showError(L(`删除项目失败：${err}`, `Failed to delete project: ${err}`));
        }
      });

      line.append(btn, rm);
      listWrap.appendChild(line);
    }
  };

  searchInp.addEventListener("input", () => {
    homeQuery = searchInp.value;
    drawList();
  });

  drawList();
  scroll.appendChild(col);
  stage.appendChild(scroll);
}
