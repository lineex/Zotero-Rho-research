import {
  AppState,
  el,
  getPlugin,
  projectHue,
  relativeTimeZh,
  shortFolderLabel,
} from "../context";
import { icon } from "../icons";
import { modalConfirm, modalForm, modalPrompt } from "../modal";

let homeQuery = "";

export async function triggerCreateProject(st: AppState): Promise<void> {
  const plugin = getPlugin();
  if (!plugin?.store) { st.showError("未连接到插件存储服务，请重启 Zotero 后重试。"); return; }
  const res = await modalForm({
    title: "新建研究项目",
    fields: [
      { key: "name", label: "项目名称", placeholder: "例如：鼻咽淋巴瘤临床回顾分析", required: true },
      { key: "desc", label: "项目简介（可选）", placeholder: "简述研究主题与数据来源" },
      { key: "samples", label: "同时加载完整示例研究文件包（CSV v1/v2、R/Py/JS、SVG 图表、带修订 DOCX）", type: "checkbox", defaultValue: "true" },
    ],
    submitLabel: "创建项目",
  });
  if (!res) return;
  try {
    await plugin.store.createProject(res.name.trim(), res.desc.trim(), [], "", res.samples === "true");
    st.toast(`已创建项目「${res.name.trim()}」`);
    st.setRoute("overview");
    await st.reload();
  } catch (err) {
    st.showError(`创建项目失败：${err}`);
  }
}

export async function triggerOpenFolderProject(st: AppState): Promise<void> {
  const plugin = getPlugin();
  if (!plugin?.actions?.pickFolder) { st.showError("当前环境不支持打开本地文件夹对话框。"); return; }
  const dir = await plugin.actions.pickFolder("选择本地文件夹作为研究项目");
  if (!dir) return;
  const parts = dir.replace(/\\/g, "/").split("/").filter(Boolean);
  const defName = parts[parts.length - 1] || "本地研究项目";
  const name = await modalPrompt("从本地文件夹创建项目", "项目名称", defName);
  if (!name) return;
  try {
    await plugin.store.createProject(name, `本地目录：${dir}`, [], dir);
    st.toast(`已打开项目「${name}」`);
    st.setRoute("overview");
    await st.reload();
  } catch (err) {
    st.showError(`打开文件夹失败：${err}`);
  }
}

export function renderHomeView(stage: HTMLElement, st: AppState): void {
  stage.textContent = "";
  const scroll = el("div", { class: "home-scroll" });
  const col = el("div", { class: "home-column" });

  const header = el("div", { class: "home-header" });
  header.appendChild(el("h1", {}, "你的项目"));
  const actions = el("div", { class: "home-actions" });
  const openBtn = el("button", { type: "button" });
  openBtn.append(icon("folder", 15), document.createTextNode("打开文件夹…"));
  openBtn.addEventListener("click", () => void triggerOpenFolderProject(st));
  const newBtn = el("button", { type: "button", class: "primary" });
  newBtn.append(icon("plus", 15, 2), document.createTextNode("新建项目"));
  newBtn.addEventListener("click", () => void triggerCreateProject(st));
  actions.append(openBtn, newBtn);
  header.appendChild(actions);
  col.appendChild(header);

  const searchWrap = el("div", { class: "search-field" });
  const searchInp = el("input", { type: "search", placeholder: "查找项目…", "aria-label": "查找项目" }) as HTMLInputElement;
  searchInp.value = homeQuery;
  searchWrap.append(icon("search", 15), searchInp);
  col.appendChild(searchWrap);

  const listWrap = el("div", { class: "home-list", role: "group", "aria-label": "项目列表" });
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
        el("strong", {}, homeQuery.trim() ? `没有匹配「${homeQuery.trim()}」的项目` : "还没有项目"),
        el("span", {}, "点击「新建项目」或「打开文件夹…」开始研究。"),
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
      nm.append(
        el("strong", {}, p.name),
        el("small", {}, `${shortFolderLabel(p)} · ${p.itemKeys.length} 篇文献 · ${p.branches.filter((b) => b.status !== "trashed").length} 条分支`),
      );
      const tm = el("span", { class: "project-row-time" }, relativeTimeZh(p.updatedAt));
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
          st.showError(`切换项目失败：${err}`);
        }
      });

      const rm = el("button", { type: "button", class: "icon-button project-row-rm", title: "从列表移除项目（不删除 Zotero 文献）" });
      rm.appendChild(icon("close", 14));
      rm.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        if ((st.ws?.projects.length || 0) <= 1) { st.toast("至少需保留一个项目。"); return; }
        const ok = await modalConfirm({
          title: "删除项目",
          message: `确定删除项目「${p.name}」吗？\n不会删除 Zotero 文库中的任何文献或附件。`,
          confirmLabel: "删除项目",
          danger: true,
        });
        if (!ok) return;
        try {
          await plugin?.store?.deleteProject?.(p.id);
          st.toast(`已删除项目「${p.name}」`);
          await st.reload();
        } catch (err) {
          st.showError(`删除项目失败：${err}`);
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
