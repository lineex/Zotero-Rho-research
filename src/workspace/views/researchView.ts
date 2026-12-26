import { BRANCH_LIMITS, flattenBranchTree, formatMarkdownCard } from "../../core/index";
import type { ResearchProject } from "../../runtime/store";
import {
  AppState,
  copyText,
  createStandaloneZoteroNote,
  el,
  getPlugin,
  getZotero,
  openEvidenceInZotero,
} from "../context";
import { branchStatusLabel, handoffStatusLabel, L, relativeTimeLabel } from "../i18n";
import { modalConfirm, modalForm, modalPrompt } from "../modal";
import { renderMatrixTab } from "./studioView";

let evSearch = "";
let evColor = "all";
let evSource: "all" | "annotation" | "clip" = "all";

export function renderResearchView(stage: HTMLElement, proj: ResearchProject, st: AppState): void {
  const plugin = getPlugin();
  stage.textContent = "";
  const scroll = el("div", { class: "page-scroll" });
  const inner = el("div", { class: "page-inner", style: "gap:14px;" });

  // Header
  const head = el("div", { class: "overview-head" });
  head.appendChild(el("h1", {}, L("研究", "Research")));
  const hActs = el("div", { class: "overview-head-actions" });
  const bSync = el("button", { type: "button", class: "verified-btn" }, L("同步 Rho-research 分类树", "Sync Rho-research Tree"));
  bSync.addEventListener("click", async () => {
    const res = await plugin?.zotero?.syncProjectCollectionTree?.(proj.id, true);
    if (res && !res.skipped) {
      st.toast(L(`已同步「${res.rootName} / ${proj.name}」及 ${res.branchCount} 条分支子分类`, `Synced "${res.rootName} / ${proj.name}" (${res.branchCount} branches)`));
      await st.reload();
    }
  });
  const bRef = el("button", { type: "button" }, L("刷新", "Refresh"));
  bRef.addEventListener("click", () => void st.reload());
  const bNew = el("button", { type: "button", class: "primary" }, L("+ 新建主分支", "+ New Main Branch"));
  bNew.addEventListener("click", async () => {
    const title = await modalPrompt(L("新建主研究分支", "New Main Branch"), L("分支标题", "Branch Title"), "", L("例如：亚组分析独立复核", "e.g., Subgroup Sensitivity Check"));
    if (!title) return;
    const br = await plugin?.store?.addBranch?.(proj.id, title, null);
    if (br) st.activeBranchId = br.id;
    st.drawer = "agent";
    st.toast(L(`已创建分支「${title}」并同步至 Rho-research`, `Created branch "${title}" & synced to Rho-research`));
    await st.reload();
  });
  hActs.append(bSync, bRef, bNew);
  head.appendChild(hActs);
  inner.appendChild(head);

  // Subtabs
  const subtabs = el("div", { class: "subtabs" });
  for (const [k, zh, en] of [
    ["overview", "概览", "Overview"],
    ["papers", "文献与矩阵", "Papers & Matrix"],
    ["branches", "研究工作树", "Branch Tree"],
    ["evidence", "证据与结果", "Evidence"],
  ] as const) {
    const b = el("button", { type: "button", class: `subtab${st.researchTab === k ? " active" : ""}` }, L(zh, en));
    b.addEventListener("click", () => { st.researchTab = k; renderResearchView(stage, proj, st); });
    subtabs.appendChild(b);
  }
  inner.appendChild(subtabs);

  if (st.researchTab === "overview") {
    const pendingHandoffs = proj.branches.flatMap((b) => b.handoffs || []).filter((h) => h.decision === "pending").length;
    const kpi = el("div", { class: "kpi-strip" });
    for (const [n, zh, en] of [
      [proj.tasks.length, "工作项", "Tasks"],
      [proj.runs.length, "最近运行", "Runs"],
      [proj.answers.length, "核验结论", "Findings"],
      [pendingHandoffs, "待审交接", "Pending Handoffs"],
    ] as const) {
      const cell = el("div", { class: "kpi-cell" });
      cell.append(el("strong", {}, String(n)), el("span", {}, L(zh, en)));
      kpi.appendChild(cell);
    }

    const qCard = el("div", { class: "surface-card row", style: "justify-content:space-between;" });
    qCard.append(
      el("div", {}, proj.researchQuestion || L("在「概览」中填写核心研究问题，并关联 Zotero 文献以组织研究工作。", "Define your core research question in Overview and link Zotero papers.")),
      el("button", { type: "button", class: "small-button" }, L("打开图谱", "Open Graph")),
    );
    qCard.querySelector("button")!.addEventListener("click", () => st.setRoute("graph"));

    const g2 = el("div", { class: "grid-2" });
    const cWork = el("div", { class: "surface-card col" });
    cWork.appendChild(el("strong", {}, L(`当前任务（${proj.tasks.length}）`, `Tasks (${proj.tasks.length})`)));
    for (const t of proj.tasks.slice(0, 6)) {
      cWork.appendChild(el("div", { style: "font-size:12.5px;" }, `${t.status === "done" ? "✓ " : "○ "}${t.title}`));
    }
    const cEv = el("div", { class: "surface-card col" });
    cEv.appendChild(el("strong", {}, L(`近期证据（${st.evidence.length}）`, `Recent Evidence (${st.evidence.length})`)));
    for (const e of st.evidence.slice(0, 5)) {
      cEv.appendChild(el("div", { style: "font-size:12px;color:var(--color-muted);" }, `[@${e.citationKey}] ${e.text.slice(0, 72)}`));
    }
    g2.append(cWork, cEv);
    inner.append(qCard, kpi, g2);
  } else if (st.researchTab === "papers") {
    const z = getZotero();
    const linkCard = el("div", { class: "surface-card col", style: "gap:8px;padding:11px 14px;" });
    const lTop = el("div", { class: "row", style: "justify-content:space-between;" });
    lTop.appendChild(el("strong", { style: "font-size:12.5px;" }, L(
      `已关联 Zotero 分类（${proj.collectionKeys.length}）与外部源目录（${proj.sources.length}）`,
      `Linked Zotero Collections (${proj.collectionKeys.length}) & Source Folders (${proj.sources.length})`,
    )));
    const lActs = el("div", { class: "row", style: "gap:6px;" });
    const bBrowseLib = el("button", { type: "button", class: "small-button primary" }, L("去 Zotero 文库勾选", "Pick in Library"));
    bBrowseLib.addEventListener("click", () => st.setRoute("library"));
    const bAddSrc = el("button", { type: "button", class: "small-button" }, L("+ 附加源目录", "+ Attach Source"));
    bAddSrc.addEventListener("click", async () => {
      const dir = await plugin?.actions?.pickFolder?.(L("选择要附加的源目录", "Select Source Folder"));
      if (!dir) return;
      const alias = await modalPrompt(L("附加源目录别名", "Source Alias"), L("别名", "Alias"), "data");
      if (!alias) return;
      await plugin?.store?.attachSourceFolder?.(proj.id, alias, dir);
      await st.reload();
    });
    lActs.append(bBrowseLib, bAddSrc);
    lTop.appendChild(lActs);
    const chips = el("div", { class: "row", style: "gap:6px;" });
    if (proj.zoteroCollectionKey) {
      const rootName = plugin?.zotero?.getRootCollectionInfo?.()?.name || "Rho-research";
      const rhoPill = el("span", { class: "pill pill-ok" }, `📁 ${rootName} / ${proj.name}`);
      chips.appendChild(rhoPill);
    }
    for (const ck of proj.collectionKeys) {
      const col = z?.Collections?.getByLibraryAndKey?.(z?.Libraries?.userLibraryID, ck);
      const pill = el("span", { class: "pill pill-accent" });
      pill.append(document.createTextNode(`${L("分类", "Collection")}: ${col?.name || ck} `));
      const x = el("button", { type: "button", class: "ghost-btn", style: "min-height:14px;padding:0 3px;font-size:11px;" }, "×");
      x.addEventListener("click", async () => { await plugin?.store?.unlinkCollectionFromProject?.(ck, proj.id); await st.reload(); });
      pill.appendChild(x);
      chips.appendChild(pill);
    }
    for (const s of proj.sources) {
      const pill = el("span", { class: "pill", title: s.root });
      pill.append(document.createTextNode(`@${s.id} (${s.name}) `));
      const x = el("button", { type: "button", class: "ghost-btn", style: "min-height:14px;padding:0 3px;font-size:11px;" }, "×");
      x.addEventListener("click", async () => { await plugin?.store?.removeSourceFolder?.(proj.id, s.id); await st.reload(); });
      pill.appendChild(x);
      chips.appendChild(pill);
    }
    if (!proj.zoteroCollectionKey && !proj.collectionKeys.length && !proj.sources.length) {
      chips.appendChild(el("span", { style: "font-size:12px;color:var(--color-meta);" }, L("尚未关联分类或附加外部目录。", "No linked collections or source folders yet.")));
    }
    linkCard.append(lTop, chips);

    const listCard = el("div", { class: "surface-card col" });
    listCard.appendChild(el("strong", { style: "font-size:13.5px;" }, L(`已关联文献（${st.papers.length}）`, `Linked Papers (${st.papers.length})`)));
    if (!st.papers.length) {
      listCard.appendChild(el("div", { class: "empty-state" }, L("请点击上方「去 Zotero 文库勾选」浏览全部分类并一键关联文献，或选中条目后点击右上角「导入文献」。", 'Click "Pick in Library" above or select items in Zotero and click "Import".')));
    } else {
      for (const p of st.papers) {
        const row = el("div", { class: "row", style: "justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--color-divider);" });
        const left = el("div", { class: "col", style: "gap:2px;flex:1;" });
        left.append(
          el("strong", { style: "font-size:13px;" }, p.title),
          el("span", { style: "font-size:11.5px;color:var(--color-meta);" }, L(
            `${p.authors || "未知作者"} · ${p.venue || ""} ${p.year || ""} · ${p.annotCount} 批注 · ${p.noteCount} 笔记`,
            `${p.authors || "Unknown"} · ${p.venue || ""} ${p.year || ""} · ${p.annotCount} annots · ${p.noteCount} notes`,
          )),
        );
        const acts = el("div", { class: "row" });
        const bLoc = el("button", { type: "button", class: "small-button" }, L("定位", "Locate"));
        bLoc.addEventListener("click", () => z?.getActiveZoteroPane?.()?.selectItem?.(p.id));
        const bMd = el("button", { type: "button", class: "small-button" }, L("复制 MD", "Copy MD"));
        bMd.addEventListener("click", async () => {
          const rich = await plugin?.api?.getItemRich?.(p.id);
          if (rich) { copyText(formatMarkdownCard(rich, { includeFrontmatter: true })); st.toast(L("已复制 Markdown 文献卡。", "Copied Markdown card.")); }
        });
        const bRm = el("button", { type: "button", class: "small-button danger-btn" }, L("移除", "Remove"));
        bRm.addEventListener("click", async () => { await plugin?.store?.removeItemFromProject?.(p.key, proj.id); await st.reload(); });
        acts.append(bLoc, bMd, bRm);
        row.append(left, acts);
        listCard.appendChild(row);
      }
    }
    const matWrap = el("div", { class: "surface-card col", style: "padding:0;overflow:hidden;" });
    renderMatrixTab(matWrap, proj, st);
    inner.append(linkCard, listCard, matWrap);
  } else if (st.researchTab === "branches") {
    const flat = flattenBranchTree(proj.branches, { includeTrashed: st.showTrashedBranches });
    const bar = el("div", { class: "row", style: "justify-content:space-between;" });
    bar.appendChild(el("span", { style: "font-size:12.5px;color:var(--color-meta);" }, L(
      `递归研究工作树（最多 ${BRANCH_LIMITS.maxDepth} 层），每条主支/分支自动映射为 Zotero「Rho-research」下的对应子分类。`,
      `Recursive branch tree (up to ${BRANCH_LIMITS.maxDepth} levels). Every main/sub-branch mirrors to a Zotero subcollection under "Rho-research".`,
    )));
    const trashLbl = el("label", { class: "row", style: "font-size:12px;cursor:pointer;" });
    const cb = el("input", { type: "checkbox" }) as HTMLInputElement;
    cb.checked = st.showTrashedBranches;
    cb.addEventListener("change", () => { st.showTrashedBranches = cb.checked; renderResearchView(stage, proj, st); });
    trashLbl.append(cb, document.createTextNode(L("显示回收站分支", "Show trashed branches")));
    bar.appendChild(trashLbl);
    inner.appendChild(bar);

    const treeCard = el("div", { class: "surface-card col", style: "gap:6px;" });
    for (const { branch, depth } of flat) {
      const card = el("div", { class: "clip-card", style: `margin-left:${Math.min(depth * 24, 160)}px;` });
      const top = el("div", { class: "row", style: "justify-content:space-between;" });
      const l = el("div", { class: "row" });
      l.append(
        el("span", { class: `pill ${branch.parentId ? "" : "pill-accent"}` }, branch.parentId ? L(`分支 L${depth}`, `Sub L${depth}`) : L("主支", "Main")),
        el("strong", {}, branch.title),
        el("span", { class: `pill ${branch.status === "accepted" ? "pill-ok" : branch.status === "trashed" ? "pill-err" : "pill-warn"}` }, branchStatusLabel(branch.status)),
      );
      const r = el("div", { class: "row" });
      if (branch.zoteroCollectionKey) {
        const bZCol = el("button", { type: "button", class: "small-button verified-btn", title: L("在 Zotero 中定位此分支对应子分类", "Locate this branch subcollection in Zotero") }, L("📁 Zotero 子分类", "📁 Subcollection"));
        bZCol.addEventListener("click", () => {
          const ok = plugin?.zotero?.selectCollectionByKey?.(branch.zoteroCollectionKey);
          if (!ok) {
            st.activeCollectionKey = branch.zoteroCollectionKey!;
            st.setRoute("library");
          }
        });
        r.appendChild(bZCol);
      }
      const bOpen = el("button", { type: "button", class: "small-button primary" }, L("打开对话", "Open Chat"));
      bOpen.addEventListener("click", () => { st.activeBranchId = branch.id; st.drawer = "agent"; st.render(); });
      const bSub = el("button", { type: "button", class: "small-button" }, L("+ 子分支", "+ Sub-branch"));
      bSub.addEventListener("click", async () => {
        const res = await modalForm({
          title: L(`派生子分支（父级：${branch.title}）`, `Spawn Sub-branch (Parent: ${branch.title})`),
          fields: [
            { key: "title", label: L("子分支标题", "Sub-branch Title"), required: true },
            { key: "goal", label: L("分支目标", "Goal"), type: "textarea" },
          ],
          submitLabel: L("创建", "Create"),
        });
        if (!res) return;
        const br = await plugin?.store?.addBranch?.(proj.id, res.title.trim(), branch.id, res.goal.trim());
        if (br) st.activeBranchId = br.id;
        await st.reload();
      });
      const bEditBr = el("button", { type: "button", class: "small-button" }, L("编辑", "Edit"));
      bEditBr.addEventListener("click", async () => {
        const res = await modalForm({
          title: L("编辑分支信息", "Edit Branch"),
          fields: [
            { key: "title", label: L("分支标题", "Branch Title"), defaultValue: branch.title, required: true },
            { key: "goal", label: L("分支目标", "Goal"), type: "textarea", defaultValue: branch.goal },
            {
              key: "status", label: L("分支状态", "Status"), type: "select", defaultValue: branch.status,
              options: [
                { value: "active", label: L("进行中", "Active") },
                { value: "accepted", label: L("已接纳", "Accepted") },
                { value: "parked", label: L("已搁置", "Parked") },
              ],
            },
          ],
          submitLabel: L("保存", "Save"),
        });
        if (!res) return;
        await plugin?.store?.updateBranch?.(proj.id, branch.id, { title: res.title.trim(), goal: res.goal.trim(), status: res.status as any });
        await st.reload();
      });
      const bSaveNote = el("button", { type: "button", class: "small-button" }, L("存为 Zotero 笔记", "Save Note"));
      bSaveNote.addEventListener("click", async () => {
        const body = `# ${branch.title}\n\n${L("目标", "Goal")}: ${branch.goal || "-"}\n\n` + branch.messages.map((m) => `[${m.role}] ${m.content}`).join("\n\n");
        await createStandaloneZoteroNote(branch.title, body);
      });
      const bTrash = el("button", { type: "button", class: "small-button danger-btn" }, branch.status === "trashed" ? L("恢复", "Restore") : L("回收", "Trash"));
      bTrash.addEventListener("click", async () => { await plugin?.store?.trashOrRestoreBranch?.(proj.id, branch.id, branch.status !== "trashed"); await st.reload(); });
      r.append(bOpen, bSub, bEditBr, bSaveNote, bTrash);
      if (branch.status === "trashed") {
        const bPerm = el("button", { type: "button", class: "small-button danger-btn" }, L("彻底删除", "Delete Forever"));
        bPerm.addEventListener("click", async () => {
          const ok = await modalConfirm({
            title: L("彻底删除分支", "Delete Branch Permanently"),
            message: L(`确定永久删除分支「${branch.title}」及其子分支吗？`, `Permanently delete "${branch.title}" and its child branches?`),
            confirmLabel: L("彻底删除", "Delete"),
            danger: true,
          });
          if (!ok) return;
          await plugin?.store?.deleteBranchPermanently?.(proj.id, branch.id);
          await st.reload();
        });
        r.appendChild(bPerm);
      }
      top.append(l, r);
      card.append(top, el("div", { style: "font-size:12px;color:var(--color-muted);" }, L(
        `${branch.goal || "未填写目标"} · ${branch.messages.length} 条消息 · ${branch.snapshots.length} 个快照 · ${relativeTimeLabel(branch.updatedAt)}`,
        `${branch.goal || "No goal"} · ${branch.messages.length} msgs · ${branch.snapshots.length} snapshots · ${relativeTimeLabel(branch.updatedAt)}`,
      )));
      if (branch.snapshots.length) {
        const snap = branch.snapshots[branch.snapshots.length - 1];
        const sDet = el("details");
        sDet.append(
          el("summary", { style: "font-size:11.5px;color:var(--color-accent-strong);cursor:pointer;" }, L(`父级 SHA-256 快照（${snap.sha256.slice(0, 12)} · ${snap.bytes} B）`, `Parent SHA-256 Snapshot (${snap.sha256.slice(0, 12)} · ${snap.bytes} B)`)),
          el("pre", { class: "console-out", style: "max-height:150px;margin-top:4px;" }, snap.content),
        );
        card.appendChild(sDet);
      }
      if (branch.handoffs.length) {
        const hs = el("div", { class: "col", style: "gap:4px;" });
        for (const h of branch.handoffs) {
          const hRow = el("div", { class: "row", style: "gap:6px;font-size:11.5px;" });
          const stBadge = el("span", { class: "pill" }, L("校验中…", "Checking…"));
          hRow.append(
            el("span", { class: `pill ${h.decision === "accepted" ? "pill-ok" : "pill-warn"}` }, `${L("交接", "Handoff")}: ${h.fromBranchTitle} (${handoffStatusLabel(h.decision)})`),
            stBadge,
          );
          void plugin?.store?.checkHandoffStale?.(proj.id, h).then((chk: { stale: boolean; reasons: string[] }) => {
            stBadge.className = `pill ${chk.stale ? "pill-err" : "pill-ok"}`;
            stBadge.textContent = chk.stale ? L("已过期", "Stale") : L("SHA-256 有效", "SHA-256 Valid");
            if (chk.reasons?.length) stBadge.title = chk.reasons.join("\n");
          });
          for (const hf of h.files || []) {
            const fb = el("button", { type: "button", class: "small-button mono" }, hf.path);
            fb.addEventListener("click", () => { st.openFileInStudio(hf.path); st.setRoute("studio"); });
            hRow.appendChild(fb);
          }
          hs.appendChild(hRow);
        }
        card.appendChild(hs);
      }
      treeCard.appendChild(card);
    }
    inner.appendChild(treeCard);
  } else {
    // Evidence & Clips
    const bar = el("div", { class: "surface-card row", style: "padding:10px 12px;" });
    const qIn = el("input", { type: "search", placeholder: L("检索高亮文本、批注、标题…", "Search highlights, comments, titles…"), style: "flex:1;" }) as HTMLInputElement;
    qIn.value = evSearch;
    const srcSel = el("select") as HTMLSelectElement;
    for (const [v, zh, en] of [["all", "全部来源", "All Sources"], ["annotation", "PDF 批注", "PDF Annotations"], ["clip", "剪藏", "Clips"]] as const) {
      const o = el("option", { value: v }, L(zh, en));
      if (evSource === v) o.selected = true;
      srcSel.appendChild(o);
    }
    const cSel = el("select") as HTMLSelectElement;
    for (const [v, zh, en] of [
      ["all", "全部颜色", "All Colors"],
      ["#ffd400", "黄色", "Yellow"],
      ["#ff6666", "红色", "Red"],
      ["#5fb236", "绿色", "Green"],
      ["#2ea8e5", "蓝色", "Blue"],
      ["#a28ae5", "紫色", "Purple"],
      ["#f19837", "橙色", "Orange"],
    ] as const) {
      const o = el("option", { value: v }, L(zh, en));
      if (evColor === v) o.selected = true;
      cSel.appendChild(o);
    }
    const listWrap = el("div", { class: "col" });
    const drawEv = () => {
      listWrap.textContent = "";
      const q = evSearch.trim().toLowerCase();
      const filtered = st.evidence.filter((e) => {
        if (evSource !== "all" && e.source !== evSource) return false;
        if (evColor !== "all" && e.color.toLowerCase() !== evColor) return false;
        return !q || e.text.toLowerCase().includes(q) || e.comment.toLowerCase().includes(q) || e.itemTitle.toLowerCase().includes(q);
      });
      if (!filtered.length) {
        listWrap.appendChild(el("div", { class: "empty-state" }, L("暂无匹配的 PDF 批注或剪藏。在 Zotero 阅读器选中文本并点击 ρ 按钮即可收录，或在「Zotero 文库」直接剪藏。", "No matching PDF annotations or clips. Highlight text in Zotero Reader or clip from Library.")));
        return;
      }
      for (const e of filtered) {
        const cc = el("div", { class: "clip-card", style: `border-left-color:${e.color || "#5046c8"}` });
        if (e.text) cc.appendChild(el("div", { style: "white-space:pre-wrap;" }, e.text));
        if (e.comment) cc.appendChild(el("span", { class: "pill pill-warn", style: "white-space:normal;" }, e.comment));
        const foot = el("div", { class: "row", style: "justify-content:space-between;font-size:11.5px;color:var(--color-meta);" });
        foot.appendChild(el("span", {}, `[@${e.citationKey}]${e.pageLabel ? ` · ${L(`第 ${e.pageLabel} 页`, `p.${e.pageLabel}`)}` : ""} · ${e.itemTitle.slice(0, 48)}`));
        const acts = el("div", { class: "row" });
        const bCopy = el("button", { type: "button", class: "small-button" }, L("复制引文", "Copy Quote"));
        bCopy.addEventListener("click", () => {
          copyText(`> ${e.text.replace(/\r?\n/g, "\n> ")}\n> — [@${e.citationKey}${e.pageLabel ? `, p.${e.pageLabel}` : ""}]`);
          st.toast(L("已复制引文块。", "Quote copied."));
        });
        const bJump = el("button", { type: "button", class: "small-button" }, L("跳至 PDF", "Open PDF"));
        bJump.addEventListener("click", () => void openEvidenceInZotero(e));
        const bDraft = el("button", { type: "button", class: "small-button" }, L("写入终稿", "To Manuscript"));
        bDraft.addEventListener("click", async () => {
          const qTxt = `> ${e.text.replace(/\r?\n/g, "\n> ")}\n> — [@${e.citationKey}${e.pageLabel ? `, p.${e.pageLabel}` : ""}]\n\n`;
          await plugin?.store?.updateManuscript?.(proj.id, { content: proj.manuscript.content + qTxt });
          st.toast(L("已插入终稿末尾。", "Appended to manuscript."));
        });
        acts.append(bCopy, bJump, bDraft);
        if (e.source === "clip") {
          const bDel = el("button", { type: "button", class: "small-button danger-btn" }, L("删除", "Delete"));
          bDel.addEventListener("click", async () => { await plugin?.store?.deleteClip?.(proj.id, e.id); await st.reload(); });
          acts.appendChild(bDel);
        }
        foot.appendChild(acts);
        cc.appendChild(foot);
        listWrap.appendChild(cc);
      }
    };
    qIn.addEventListener("input", () => { evSearch = qIn.value; drawEv(); });
    srcSel.addEventListener("change", () => { evSource = srcSel.value as any; drawEv(); });
    cSel.addEventListener("change", () => { evColor = cSel.value; drawEv(); });

    const bNote = el("button", { type: "button", class: "small-button verified-btn" }, L("合成为 Zotero 笔记", "Synthesize Zotero Note"));
    bNote.addEventListener("click", async () => {
      const body = st.evidence.map((e) => `> ${e.text}\n— [@${e.citationKey}${e.pageLabel ? `, p.${e.pageLabel}` : ""}]${e.comment ? `\n${L("批注", "Note")}: ${e.comment}` : ""}`).join("\n\n");
      if (body) await createStandaloneZoteroNote(`${proj.name} — ${L("证据汇总", "Evidence Summary")} (${st.evidence.length})`, body);
    });
    bar.append(qIn, srcSel, cSel, bNote);
    drawEv();
    inner.append(bar, listWrap);
  }

  scroll.appendChild(inner);
  stage.appendChild(scroll);
}
