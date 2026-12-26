import type { ResearchProject } from "../../runtime/store";
import {
  AppState,
  copyText,
  el,
  formatBytes,
  getPlugin,
  getZotero,
  renderSafeMarkdown,
  shortFolderLabel,
} from "../context";
import { L, msStatusLabel, relativeTimeLabel } from "../i18n";
import { icon } from "../icons";
import { modalConfirm, modalForm, modalPrompt, openRuntimeSettingsModal } from "../modal";
import { exportEvidenceBundleZip } from "./skillsView";

let paperQuickFilter = "";

export function renderOverviewView(stage: HTMLElement, proj: ResearchProject, st: AppState): void {
  const plugin = getPlugin();
  const z = getZotero();
  stage.textContent = "";

  const scroll = el("div", { class: "page-scroll" });
  const inner = el("div", { class: "page-inner" });

  // Header
  const head = el("div", { class: "overview-head" });
  const titleBox = el("div");
  const activeBrCount = proj.branches.filter((b) => b.status !== "trashed").length;
  titleBox.append(
    el("h1", {}, proj.name),
    el("p", { class: "overview-sub" }, L(
      `${shortFolderLabel(proj)} · ${st.papers.length} 篇文献 · ${st.files.length} 个文件 · ${activeBrCount} 条分支`,
      `${shortFolderLabel(proj)} · ${st.papers.length} papers · ${st.files.length} files · ${activeBrCount} branches`,
    )),
  );
  const hActs = el("div", { class: "overview-head-actions" });
  const btnOpenWs = el("button", { type: "button", class: "primary" });
  btnOpenWs.append(icon("layout", 15), document.createTextNode(L("打开工作区", "Open Studio")));
  btnOpenWs.addEventListener("click", () => st.setRoute("studio"));

  const btnAsk = el("button", { type: "button" });
  btnAsk.append(icon("chat", 15), document.createTextNode(L("询问智能体", "Ask Agent")));
  btnAsk.addEventListener("click", () => { st.drawer = "agent"; st.render(); });

  hActs.append(btnOpenWs, btnAsk);
  head.append(titleBox, hActs);
  inner.appendChild(head);

  // Full project action strip (including direct Rho-research Zotero tree link!)
  const actBar = el("div", { class: "row", style: "gap:6px;flex-wrap:wrap;padding-bottom:6px;border-bottom:1px solid var(--color-divider);" });
  const mkAct = (label: string, fn: () => void, cls = "small-button", title?: string) => {
    const b = el("button", { type: "button", class: cls, ...(title ? { title } : {}) }, label);
    b.addEventListener("click", fn);
    actBar.appendChild(b);
  };
  const rootName = plugin?.zotero?.getRootCollectionInfo?.()?.name || "Rho-research";
  mkAct(
    proj.zoteroCollectionKey ? L(`📁 ${rootName} / 本项目`, `📁 ${rootName} / Project`) : L(`同步 ${rootName} 目录树`, `Sync ${rootName} Tree`),
    async () => {
      if (proj.zoteroCollectionKey) {
        const ok = plugin?.zotero?.selectCollectionByKey?.(proj.zoteroCollectionKey);
        if (!ok) {
          st.activeCollectionKey = proj.zoteroCollectionKey;
          st.setRoute("library");
        } else {
          st.toast(L(`已在 Zotero 定位「${rootName} / ${proj.name}」`, `Located "${rootName} / ${proj.name}" in Zotero`));
        }
      } else {
        const res = await plugin?.zotero?.syncProjectCollectionTree?.(proj.id, true);
        if (res && !res.skipped) {
          st.toast(L(`已同步至「${res.rootName} / ${proj.name}」（${res.branchCount} 条分支）`, `Synced to "${res.rootName} / ${proj.name}" (${res.branchCount} branches)`));
          await st.reload({ soft: true });
        }
      }
    },
    "small-button verified-btn",
    L(`定位或同步本项目与分支到 Zotero「${rootName}」层级分类树`, `Locate or sync this project & branches in Zotero "${rootName}" collection tree`),
  );
  mkAct(L("加载完整示例包", "Load Sample Pack"), async () => {
    const r = await plugin?.store?.populateSampleResearchPack?.(proj.id, false);
    st.toast(L(
      `示例包已就绪：新建 ${r?.created?.length ?? 0} 个文件，跳过 ${r?.skipped?.length ?? 0} 个已有文件。`,
      `Sample pack ready: ${r?.created?.length ?? 0} created, ${r?.skipped?.length ?? 0} skipped.`,
    ));
    await st.reload();
  });
  mkAct(L("浏览 Zotero 文库", "Browse Library"), () => st.setRoute("library"));
  mkAct(L("绑定目录", "Link Folder"), async () => {
    const dir = await plugin?.actions?.pickFolder?.(L("选择项目本地目录", "Select Project Folder"));
    if (!dir) return;
    await plugin?.store?.updateProjectMeta?.(proj.id, { folderPath: dir });
    await st.reload();
  });
  mkAct(L("附加源目录", "Attach Source"), async () => {
    const dir = await plugin?.actions?.pickFolder?.(L("选择要附加的源目录", "Select Source Folder"));
    if (!dir) return;
    const alias = await modalPrompt(L("附加源目录别名", "Source Alias"), L("别名（用于 @alias 引用）", "Alias (for @alias paths)"), "data");
    if (!alias) return;
    await plugin?.store?.attachSourceFolder?.(proj.id, alias, dir);
    await st.reload();
  });
  mkAct(L("关联当前分类", "Link Collection"), async () => {
    const col = z?.getActiveZoteroPane?.()?.getSelectedCollection?.();
    if (!col) { st.toast(L("请先在 Zotero 左侧栏选中一个分类，或前往「Zotero 文库」标签一键关联。", "Select a collection in Zotero first, or link one in Library.")); return; }
    await plugin?.store?.linkCollectionToProject?.(col.key, proj.id);
    st.toast(L(`已关联分类「${col.name}」`, `Linked collection "${col.name}"`));
    await st.reload();
  });
  mkAct(L("环境与自动寻路", "Runtimes"), () => openRuntimeSettingsModal(st));
  mkAct(L("重命名", "Rename"), async () => {
    const name = await modalPrompt(L("重命名项目", "Rename Project"), L("新项目名称", "New Project Name"), proj.name);
    if (!name) return;
    await plugin?.store?.updateProjectMeta?.(proj.id, { name });
    await st.reload();
  });
  mkAct(L("导出证据包 ZIP", "Export ZIP"), () => void exportEvidenceBundleZip(proj, st));
  mkAct(L("删除项目", "Delete"), async () => {
    if ((st.ws?.projects.length || 0) <= 1) { st.toast(L("至少需保留一个项目。", "At least one project must remain.")); return; }
    const ok = await modalConfirm({
      title: L("删除项目", "Delete Project"),
      message: L(`确定删除项目「${proj.name}」吗？\n不会删除 Zotero 文库中的任何文献。`, `Delete project "${proj.name}"?\nNo items in Zotero will be deleted.`),
      confirmLabel: L("删除", "Delete"),
      danger: true,
    });
    if (!ok) return;
    await plugin?.store?.deleteProject?.(proj.id);
    st.setRoute("home");
    await st.reload();
  }, "small-button danger-btn");
  inner.appendChild(actBar);

  // Collapsible Project Notes Topics
  const topics = el("details", { class: "guide-details" });
  const headings = (proj.projectNotes || "").split(/\r?\n/).filter((l) => /^##\s+/.test(l)).map((l) => l.replace(/^##\s+/, "").trim());
  topics.appendChild(el("summary", {}, L(`项目笔记中的主题 · ${headings.length}`, `Topics in Project Notes · ${headings.length}`)));
  const tBody = el("div", { style: "padding-top:10px;" });
  if (headings.length) {
    const chips = el("div", { class: "row" });
    for (const h of headings) chips.appendChild(el("span", { class: "pill pill-accent" }, h));
    tBody.appendChild(chips);
  }
  const mdMini = el("div", { class: "ms-preview", style: "border:0;padding:8px 0 0;max-height:180px;" });
  renderSafeMarkdown(mdMini, proj.projectNotes);
  tBody.appendChild(mdMini);
  topics.appendChild(tBody);
  inner.appendChild(topics);

  // Answer Board
  const board = el("section", { class: "answer-board-card" });
  const bHead = el("div", { class: "row", style: "justify-content:space-between;" });
  bHead.appendChild(el("span", { class: "board-eyebrow" }, L("最新结论", "LATEST FINDINGS")));
  const bRight = el("div", { class: "row" });

  const answers = proj.answers || [];
  if (answers.length) {
    st.answerIndex = Math.max(0, Math.min(st.answerIndex, answers.length - 1));
    const pager = el("div", { class: "board-pager" });
    const prev = el("button", { type: "button", title: L("上一条结论", "Previous") }, "‹");
    prev.disabled = st.answerIndex <= 0;
    prev.addEventListener("click", () => { st.answerIndex--; renderOverviewView(stage, proj, st); });
    const next = el("button", { type: "button", title: L("下一条结论", "Next") }, "›");
    next.disabled = st.answerIndex >= answers.length - 1;
    next.addEventListener("click", () => { st.answerIndex++; renderOverviewView(stage, proj, st); });
    pager.append(prev, el("span", {}, L(`结论 ${st.answerIndex + 1} / ${answers.length}`, `${st.answerIndex + 1} / ${answers.length}`)), next);
    bRight.appendChild(pager);
  }
  const addAnsBtn = el("button", { type: "button", class: "small-button" }, L("+ 记录结论", "+ Record Finding"));
  addAnsBtn.addEventListener("click", async () => {
    const res = await modalForm({
      title: L("记录研究结论", "Record Research Finding"),
      fields: [
        { key: "q", label: L("研究子问题", "Sub-question"), placeholder: L("例如：主要暴露与 28 天死亡率是否相关？", "e.g., Is the exposure associated with 28-day mortality?"), required: true },
        { key: "a", label: L("核实结论（可含 [@citeKey]）", "Verified finding (supports [@citeKey])"), type: "textarea", placeholder: L("概括结论、效应量与限制条件…", "Summarize result, effect size, and caveats…"), required: true },
      ],
      submitLabel: L("保存结论", "Save Finding"),
    });
    if (!res) return;
    await plugin?.store?.upsertAnswer?.(proj.id, { question: res.q.trim(), answer: res.a.trim(), status: "verified" });
    st.answerIndex = 0;
    st.toast(L("已记录研究结论。", "Finding recorded."));
    await st.reload();
  });
  bRight.appendChild(addAnsBtn);
  bHead.appendChild(bRight);
  board.appendChild(bHead);

  if (answers.length) {
    const cur = answers[st.answerIndex];
    const topMeta = el("div", { class: "row", style: "justify-content:space-between;" });
    topMeta.appendChild(el("div", { style: "font-size:12px;color:var(--color-verified-text);" }, L(`已核实 · ${relativeTimeLabel(cur.updatedAt)}`, `Verified · ${relativeTimeLabel(cur.updatedAt)}`)));
    const aActs = el("div", { class: "row", style: "gap:4px;" });
    const bEditAns = el("button", { type: "button", class: "small-button" }, L("编辑", "Edit"));
    bEditAns.addEventListener("click", async () => {
      const res = await modalForm({
        title: L("编辑研究结论", "Edit Finding"),
        fields: [
          { key: "q", label: L("研究子问题", "Sub-question"), defaultValue: cur.question, required: true },
          { key: "a", label: L("结论正文", "Finding"), type: "textarea", defaultValue: cur.answer, required: true },
        ],
        submitLabel: L("更新", "Update"),
      });
      if (!res) return;
      await plugin?.store?.upsertAnswer?.(proj.id, { ...cur, question: res.q.trim(), answer: res.a.trim() });
      await st.reload();
    });
    const bDelAns = el("button", { type: "button", class: "small-button danger-btn" }, L("删除", "Delete"));
    bDelAns.addEventListener("click", async () => {
      const ok = await modalConfirm({ title: L("删除结论", "Delete Finding"), message: L(`确定删除结论「${cur.question}」吗？`, `Delete finding "${cur.question}"?`), confirmLabel: L("删除", "Delete"), danger: true });
      if (!ok) return;
      await plugin?.store?.deleteAnswer?.(proj.id, cur.id);
      st.answerIndex = 0;
      await st.reload();
    });
    aActs.append(bEditAns, bDelAns);
    topMeta.appendChild(aActs);
    board.appendChild(el("div", { class: "board-title" }, cur.question));
    board.appendChild(topMeta);
    const ansMd = el("div", { class: "ms-preview", style: "border:0;padding:0;" });
    renderSafeMarkdown(ansMd, cur.answer);
    board.appendChild(ansMd);
  } else {
    board.appendChild(
      el("div", { class: "board-title", style: "color:var(--color-meta);font-weight:500;font-size:16px;" }, proj.researchQuestion || L("尚未记录研究问题与结论，可在下方填写可证伪研究问题，或点击「+ 记录结论」。", 'No findings recorded yet. Define a falsifiable question below or click "+ Record Finding".')),
    );
  }
  inner.appendChild(board);

  // Two-column layout
  const cols = el("div", { class: "overview-columns" });
  const main = el("div", { class: "overview-main" });
  const side = el("div", { class: "overview-side" });

  // 1. Study Framing
  const frameSec = el("section", { class: "section-block" });
  const frameHead = el("div", { class: "section-head" });
  frameHead.appendChild(el("h2", {}, L("研究问题与可证伪判据", "Research Question & Falsifier")));
  const saveGoalBtn = el("button", { type: "button", class: "small-button primary" }, L("保存目标", "Save Goal"));
  frameHead.appendChild(saveGoalBtn);
  frameSec.appendChild(frameHead);

  const frameCard = el("div", { class: "surface-card grid-2" });
  const rqBox = el("div");
  rqBox.appendChild(el("label", { class: "field-label" }, L("核心研究问题", "Core Research Question")));
  const rqTa = el("textarea", { style: "width:100%;min-height:66px;", placeholder: L("写明人群、暴露/干预、对照、结局与时间零点…", "Specify population, exposure/intervention, comparator, outcome, and time zero…") }) as HTMLTextAreaElement;
  rqTa.value = proj.researchQuestion || "";
  rqBox.appendChild(rqTa);

  const flBox = el("div");
  flBox.appendChild(el("label", { class: "field-label" }, L("可证伪判据 / 关键假设", "Falsifier / Key Criterion")));
  const flTa = el("textarea", { style: "width:100%;min-height:66px;", placeholder: L("何种证据出现时将推翻当前假设？", "What empirical observation would falsify your hypothesis?") }) as HTMLTextAreaElement;
  flTa.value = proj.falsifier || "";
  flBox.appendChild(flTa);
  frameCard.append(rqBox, flBox);
  saveGoalBtn.addEventListener("click", async () => {
    await plugin?.store?.updateProjectMeta?.(proj.id, { researchQuestion: rqTa.value, falsifier: flTa.value });
    st.toast(L("已保存研究问题与可证伪判据。", "Saved research question & falsifier."));
    await st.reload({ soft: true });
  });
  frameSec.appendChild(frameCard);
  main.appendChild(frameSec);

  // 2. Results & Figures
  const resFiles = st.files.filter((f) => f.kind === "image" || f.kind === "table" || f.kind === "docx" || /\.html?$/i.test(f.name)).slice(0, 8);
  const resSec = el("section", { class: "section-block" });
  const rHead = el("div", { class: "section-head" });
  const rTitle = el("h2", {}, L("结果与图表", "Results & Figures"));
  rTitle.appendChild(el("span", { class: "section-count" }, String(st.files.length)));
  const rMore = el("button", { type: "button", class: "text-button" }, L("查看全部文件 ›", "View all files ›"));
  rMore.addEventListener("click", () => { st.filesFilter = "all"; st.openTab({ id: "files", kind: "files", title: L("文件", "Files") }); st.setRoute("studio"); });
  rHead.append(rTitle, rMore);
  resSec.appendChild(rHead);

  if (!resFiles.length) {
    resSec.appendChild(el("div", { class: "surface-card", style: "color:var(--color-meta);font-size:12.5px;" }, L("暂无图表、表格或 Word 稿件。点击「打开工作区」新建文件或加载示例包。", "No figures, tables, or DOCX files yet. Open Studio or load the sample pack.")));
  } else {
    const fGrid = el("div", { class: "figure-grid" });
    for (const f of resFiles) {
      const card = el("button", { type: "button", class: "figure-card" });
      const thumb = el("div", { class: "figure-thumb" });
      if (f.kind === "image") {
        const img = el("img", { alt: f.name }) as HTMLImageElement;
        thumb.appendChild(img);
        void plugin?.store?.readProjectBinaryFile?.(proj.id, f.path).then(({ bytes }: { bytes: Uint8Array }) => {
          const ext = f.ext.replace(".", "").toLowerCase();
          const mime = ext === "svg" ? "image/svg+xml" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "image/png";
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          img.src = URL.createObjectURL(new Blob([copy], { type: mime }));
        }).catch(() => { thumb.appendChild(icon("image", 24)); });
      } else {
        thumb.appendChild(icon(f.kind === "table" ? "table" : "document", 24));
      }
      const nm = el("div", { class: "figure-name" });
      nm.append(el("strong", {}, f.name), el("small", {}, formatBytes(f.bytes)));
      card.append(thumb, nm);
      card.addEventListener("click", () => { st.openFileInStudio(f.path); st.setRoute("studio"); });
      fGrid.appendChild(card);
    }
    resSec.appendChild(fGrid);
  }
  main.appendChild(resSec);

  // 3. Linked Zotero Papers
  const pSec = el("section", { class: "section-block" });
  const pHead = el("div", { class: "section-head" });
  const pTitle = el("h2", {}, L("关联文献", "Linked Papers"));
  pTitle.appendChild(el("span", { class: "section-count" }, String(st.papers.length)));
  const pHeadRight = el("div", { class: "row", style: "gap:6px;" });
  const pFilter = el("input", { type: "search", placeholder: L("筛选已关联文献…", "Filter linked papers…"), style: "width:170px;padding:3px 8px;font-size:12px;" }) as HTMLInputElement;
  pFilter.value = paperQuickFilter;
  const pLib = el("button", { type: "button", class: "text-button" }, L("去 Zotero 文库浏览 ›", "Browse Library ›"));
  pLib.addEventListener("click", () => st.setRoute("library"));
  const pMore = el("button", { type: "button", class: "text-button" }, L("进入对比矩阵 ›", "Comparison Matrix ›"));
  pMore.addEventListener("click", () => { st.researchTab = "papers"; st.setRoute("research"); });
  pHeadRight.append(pFilter, pLib, pMore);
  pHead.append(pTitle, pHeadRight);
  pSec.appendChild(pHead);

  const pWrap = el("div");
  const drawLinkedPapers = () => {
    pWrap.textContent = "";
    const q = paperQuickFilter.trim().toLowerCase();
    const list = st.papers.filter((p) => !q || p.title.toLowerCase().includes(q) || p.authors.toLowerCase().includes(q) || p.year.includes(q));
    if (!list.length) {
      pWrap.appendChild(el("div", { class: "surface-card", style: "color:var(--color-meta);font-size:12.5px;" }, st.papers.length ? L("没有匹配的关联文献。", "No matching papers.") : L("尚未关联 Zotero 文献。点击上方「浏览 Zotero 文库」直接查看分类并一键加入/引用，或将文献拖入 Zotero 的 Rho-research 子分类。", 'No linked Zotero papers yet. Browse Library to add items, or drag items into this project under "Rho-research" in Zotero.')));
      return;
    }
    const pList = el("div", { class: "surface-card col", style: "gap:0;padding:4px 14px;max-height:360px;overflow-y:auto;" });
    for (const p of list) {
      const row = el("div", { class: "row", style: "justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--color-divider);" });
      const left = el("div", { class: "col", style: "gap:2px;flex:1;min-width:0;" });
      left.append(
        el("strong", { style: "font-size:13px;" }, p.title),
        el("span", { style: "font-size:11.5px;color:var(--color-meta);" }, L(
          `${p.authors || "未知作者"} · ${p.year || "无年份"} · @${p.citationKey} · ${p.annotCount} 批注`,
          `${p.authors || "Unknown"} · ${p.year || "n.d."} · @${p.citationKey} · ${p.annotCount} annots`,
        )),
      );
      const right = el("div", { class: "row", style: "gap:4px;" });
      const bLocate = el("button", { type: "button", class: "small-button" }, L("定位", "Locate"));
      bLocate.addEventListener("click", () => z?.getActiveZoteroPane?.()?.selectItem?.(p.id));
      const bCite = el("button", { type: "button", class: "small-button" }, "[@key]");
      bCite.addEventListener("click", () => { copyText(`[@${p.citationKey}]`); st.toast(L(`已复制 [@${p.citationKey}]`, `Copied [@${p.citationKey}]`)); });
      const bRm = el("button", { type: "button", class: "small-button danger-btn" }, L("移除", "Remove"));
      bRm.addEventListener("click", async () => { await plugin?.store?.removeItemFromProject?.(p.key, proj.id); await st.reload(); });
      right.append(bLocate, bCite, bRm);
      row.append(left, right);
      pList.appendChild(row);
    }
    pWrap.appendChild(pList);
  };
  pFilter.addEventListener("input", () => { paperQuickFilter = pFilter.value; drawLinkedPapers(); });
  drawLinkedPapers();
  pSec.appendChild(pWrap);
  main.appendChild(pSec);

  // RIGHT RAIL: Continue Working
  side.appendChild(el("h2", { style: "font-size:14.5px;font-weight:650;" }, L("继续工作", "Continue Working")));

  const wsCard = el("button", { type: "button", class: "workspace-card" });
  const wsHead = el("div", { class: "workspace-card-head" });
  const viewCnt = st.leftTabs.length + (st.splitOpen ? st.rightTabs.length : 0);
  wsHead.append(el("strong", {}, L("工作区", "Studio")), el("small", {}, L(`${viewCnt} 个视图`, `${viewCnt} view(s)`)), icon("chevron", 14));
  const mini = el("div", { class: "mini-layout" });
  const mp = el("div", { class: "mini-pane" });
  const mt = el("div", { class: "mini-tabs" });
  mt.append(el("i", { class: "on" }), el("i"), el("i"));
  const mf = el("div", { class: "mini-face" });
  mf.append(icon("folder", 12), document.createTextNode(st.leftTabs[0]?.title || L("文件", "Files")));
  mp.append(mt, mf);
  mini.appendChild(mp);
  wsCard.append(wsHead, mini);
  wsCard.addEventListener("click", () => st.setRoute("studio"));
  side.appendChild(wsCard);

  const notesCard = el("button", { type: "button", class: "notes-card" });
  const sheet = el("span", { class: "notes-sheet" });
  sheet.append(el("i"), el("i"), el("i"));
  const nn = el("span", { class: "notes-name" });
  nn.append(el("strong", {}, L("共享笔记", "Project Notes")), el("small", {}, "project-notes.md"));
  notesCard.append(sheet, nn, icon("chevron", 14));
  notesCard.addEventListener("click", () => { st.drawer = "notes"; st.render(); });
  side.appendChild(notesCard);

  const msCard = el("button", { type: "button", class: "notes-card" });
  const msSheet = el("span", { class: "notes-sheet" });
  msSheet.append(el("i"), el("i"), el("i"));
  const mn = el("span", { class: "notes-name" });
  mn.append(
    el("strong", {}, L("终稿文稿", "Manuscript")),
    el("small", {}, `${proj.manuscript.trackedPath || L("内置草稿", "Built-in Draft")} · ${msStatusLabel(proj.manuscript.status)}`),
  );
  msCard.append(msSheet, mn, icon("chevron", 14));
  msCard.addEventListener("click", () => {
    st.openTab({ id: "manuscript", kind: "manuscript", title: L("终稿写作", "Manuscript") });
    st.setRoute("studio");
  });
  side.appendChild(msCard);

  // Tasks mini checklist
  const taskBox = el("div", { class: "surface-card col", style: "gap:6px;" });
  const tkHead = el("div", { class: "row", style: "justify-content:space-between;" });
  tkHead.appendChild(el("strong", { style: "font-size:13px;" }, L(`待办事项 (${proj.tasks.filter((t) => t.status !== "done").length})`, `Tasks (${proj.tasks.filter((t) => t.status !== "done").length})`)));
  const tkAdd = el("button", { type: "button", class: "icon-button", title: L("新增任务", "Add Task") });
  tkAdd.appendChild(icon("plus", 14));
  tkAdd.addEventListener("click", async () => {
    const res = await modalForm({
      title: L("新增待办任务", "Add Task"),
      fields: [{ key: "t", label: L("任务标题", "Task Title"), placeholder: L("例如：核查亚组敏感性分析", "e.g., Verify subgroup sensitivity analysis"), required: true }],
      submitLabel: L("添加", "Add"),
    });
    if (!res) return;
    await plugin?.store?.upsertTask?.(proj.id, { title: res.t.trim(), owner: "human", status: "todo" });
    await st.reload();
  });
  tkHead.appendChild(tkAdd);
  taskBox.appendChild(tkHead);
  for (const t of proj.tasks) {
    const row = el("div", { class: "row", style: "font-size:12.5px;gap:5px;flex-wrap:nowrap;" });
    const cb = el("input", { type: "checkbox" }) as HTMLInputElement;
    cb.checked = t.status === "done";
    cb.addEventListener("change", async () => {
      await plugin?.store?.upsertTask?.(proj.id, { ...t, status: cb.checked ? "done" : "todo" });
      await st.reload({ soft: true });
    });
    const span = el("span", { style: `flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${t.status === "done" ? "text-decoration:line-through;color:var(--color-meta);" : ""}`, title: t.title }, t.title);
    const stSel = el("select", { style: "padding:1px 4px;font-size:10.5px;" }) as HTMLSelectElement;
    for (const [v, zh, en] of [["todo", "待办", "Todo"], ["doing", "进行", "Doing"], ["done", "完成", "Done"], ["blocked", "阻塞", "Blocked"]] as const) {
      const o = el("option", { value: v }, L(zh, en));
      if (t.status === v) o.selected = true;
      stSel.appendChild(o);
    }
    stSel.addEventListener("change", async () => {
      await plugin?.store?.upsertTask?.(proj.id, { ...t, status: stSel.value as any });
      await st.reload({ soft: true });
    });
    const bDelTk = el("button", { type: "button", class: "icon-button", style: "width:20px;height:20px;min-height:20px;", title: L("删除任务", "Delete Task") }, "×");
    bDelTk.addEventListener("click", async () => {
      await plugin?.store?.deleteTask?.(proj.id, t.id);
      await st.reload();
    });
    row.append(cb, span, stSel, bDelTk);
    taskBox.appendChild(row);
  }
  side.appendChild(taskBox);

  cols.append(main, side);
  inner.appendChild(cols);
  scroll.appendChild(inner);
  stage.appendChild(scroll);
}
