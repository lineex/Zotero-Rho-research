import { BRANCH_LIMITS, flattenBranchTree, formatMarkdownCard } from "../../core/index";
import type { ResearchProject } from "../../runtime/store";
import {
  AppState,
  BRANCH_STATUS_ZH,
  copyText,
  createStandaloneZoteroNote,
  el,
  getPlugin,
  getZotero,
  HANDOFF_STATUS_ZH,
  openEvidenceInZotero,
  relativeTimeZh,
} from "../context";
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

  // Header matching 05_research.png
  const head = el("div", { class: "overview-head" });
  head.appendChild(el("h1", {}, "研究"));
  const hActs = el("div", { class: "overview-head-actions" });
  const bRef = el("button", { type: "button" }, "刷新");
  bRef.addEventListener("click", () => void st.reload());
  const bNew = el("button", { type: "button", class: "primary" }, "+ 新建对话分支");
  bNew.addEventListener("click", async () => {
    const title = await modalPrompt("新建根对话分支", "分支标题", "", "例如：亚组分析独立复核");
    if (!title) return;
    const br = await plugin?.store?.addBranch?.(proj.id, title, null);
    if (br) st.activeBranchId = br.id;
    st.drawer = "agent";
    st.toast(`已创建分支「${title}」`);
    await st.reload();
  });
  hActs.append(bRef, bNew);
  head.appendChild(hActs);
  inner.appendChild(head);

  // Subtabs matching 05_research.png
  const subtabs = el("div", { class: "subtabs" });
  for (const [k, l] of [["overview", "概览"], ["papers", "文献与矩阵"], ["branches", "研究工作树"], ["evidence", "证据与结果"]] as const) {
    const b = el("button", { type: "button", class: `subtab${st.researchTab === k ? " active" : ""}` }, l);
    b.addEventListener("click", () => { st.researchTab = k; renderResearchView(stage, proj, st); });
    subtabs.appendChild(b);
  }
  inner.appendChild(subtabs);

  if (st.researchTab === "overview") {
    const pendingHandoffs = proj.branches.flatMap((b) => b.handoffs || []).filter((h) => h.decision === "pending").length;
    const kpi = el("div", { class: "kpi-strip" });
    for (const [n, l] of [
      [proj.tasks.length, "工作项"],
      [proj.runs.length, "最近运行"],
      [proj.answers.length, "核验结论"],
      [pendingHandoffs, "待审交接"],
    ] as const) {
      const cell = el("div", { class: "kpi-cell" });
      cell.append(el("strong", {}, String(n)), el("span", {}, l));
      kpi.appendChild(cell);
    }

    const qCard = el("div", { class: "surface-card row", style: "justify-content:space-between;" });
    qCard.append(
      el("div", {}, proj.researchQuestion || "在「概览」中填写核心研究问题，并关联 Zotero 文献以组织研究工作。"),
      el("button", { type: "button", class: "small-button" }, "打开图谱"),
    );
    qCard.querySelector("button")!.addEventListener("click", () => st.setRoute("graph"));

    const g2 = el("div", { class: "grid-2" });
    const cWork = el("div", { class: "surface-card col" });
    cWork.appendChild(el("strong", {}, `当前任务（${proj.tasks.length}）`));
    for (const t of proj.tasks.slice(0, 6)) {
      cWork.appendChild(el("div", { style: "font-size:12.5px;" }, `${t.status === "done" ? "✓ " : "○ "}${t.title}`));
    }
    const cEv = el("div", { class: "surface-card col" });
    cEv.appendChild(el("strong", {}, `近期证据（${st.evidence.length}）`));
    for (const e of st.evidence.slice(0, 5)) {
      cEv.appendChild(el("div", { style: "font-size:12px;color:var(--color-muted);" }, `[@${e.citationKey}] ${e.text.slice(0, 72)}`));
    }
    g2.append(cWork, cEv);
    inner.append(qCard, kpi, g2);
  } else if (st.researchTab === "papers") {
    const z = getZotero();
    const linkCard = el("div", { class: "surface-card col", style: "gap:8px;padding:11px 14px;" });
    const lTop = el("div", { class: "row", style: "justify-content:space-between;" });
    lTop.appendChild(el("strong", { style: "font-size:12.5px;" }, `已关联 Zotero 分类（${proj.collectionKeys.length}）与外部源目录（${proj.sources.length}）`));
    const lActs = el("div", { class: "row", style: "gap:6px;" });
    const bBrowseLib = el("button", { type: "button", class: "small-button primary" }, "去 Zotero 文库勾选");
    bBrowseLib.addEventListener("click", () => st.setRoute("library"));
    const bAddSrc = el("button", { type: "button", class: "small-button" }, "+ 附加源目录");
    bAddSrc.addEventListener("click", async () => {
      const dir = await plugin?.actions?.pickFolder?.("选择要附加的源目录");
      if (!dir) return;
      const alias = await modalPrompt("附加源目录别名", "别名", "data");
      if (!alias) return;
      await plugin?.store?.attachSourceFolder?.(proj.id, alias, dir);
      await st.reload();
    });
    lActs.append(bBrowseLib, bAddSrc);
    lTop.appendChild(lActs);
    const chips = el("div", { class: "row", style: "gap:6px;" });
    for (const ck of proj.collectionKeys) {
      const col = z?.Collections?.getByLibraryAndKey?.(z?.Libraries?.userLibraryID, ck);
      const pill = el("span", { class: "pill pill-accent" });
      pill.append(document.createTextNode(`分类：${col?.name || ck} `));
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
    if (!proj.collectionKeys.length && !proj.sources.length) {
      chips.appendChild(el("span", { style: "font-size:12px;color:var(--color-meta);" }, "尚未关联分类或附加外部目录。"));
    }
    linkCard.append(lTop, chips);

    const listCard = el("div", { class: "surface-card col" });
    listCard.appendChild(el("strong", { style: "font-size:13.5px;" }, `已关联文献（${st.papers.length}）`));
    if (!st.papers.length) {
      listCard.appendChild(el("div", { class: "empty-state" }, "请点击上方「去 Zotero 文库勾选」浏览全部分类并一键关联文献，或选中条目后点击右上角「导入文献」。"));
    } else {
      for (const p of st.papers) {
        const row = el("div", { class: "row", style: "justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--color-divider);" });
        const left = el("div", { class: "col", style: "gap:2px;flex:1;" });
        left.append(
          el("strong", { style: "font-size:13px;" }, p.title),
          el("span", { style: "font-size:11.5px;color:var(--color-meta);" }, `${p.authors || "未知作者"} · ${p.venue || ""} ${p.year || ""} · ${p.annotCount} 批注 · ${p.noteCount} 笔记`),
        );
        const acts = el("div", { class: "row" });
        const bLoc = el("button", { type: "button", class: "small-button" }, "定位");
        bLoc.addEventListener("click", () => z?.getActiveZoteroPane?.()?.selectItem?.(p.id));
        const bMd = el("button", { type: "button", class: "small-button" }, "复制 MD");
        bMd.addEventListener("click", async () => {
          const rich = await plugin?.api?.getItemRich?.(p.id);
          if (rich) { copyText(formatMarkdownCard(rich, { includeFrontmatter: true })); st.toast("已复制 Markdown 文献卡。"); }
        });
        const bRm = el("button", { type: "button", class: "small-button danger-btn" }, "移除");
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
    bar.appendChild(el("span", { style: "font-size:12.5px;color:var(--color-meta);" }, `递归研究工作树（最多 ${BRANCH_LIMITS.maxDepth} 层），每条分支拥有独立快照、消息与成果交接。`));
    const trashLbl = el("label", { class: "row", style: "font-size:12px;cursor:pointer;" });
    const cb = el("input", { type: "checkbox" }) as HTMLInputElement;
    cb.checked = st.showTrashedBranches;
    cb.addEventListener("change", () => { st.showTrashedBranches = cb.checked; renderResearchView(stage, proj, st); });
    trashLbl.append(cb, document.createTextNode("显示回收站分支"));
    bar.appendChild(trashLbl);
    inner.appendChild(bar);

    const treeCard = el("div", { class: "surface-card col", style: "gap:6px;" });
    for (const { branch, depth } of flat) {
      const card = el("div", { class: "clip-card", style: `margin-left:${Math.min(depth * 24, 160)}px;` });
      const top = el("div", { class: "row", style: "justify-content:space-between;" });
      const l = el("div", { class: "row" });
      l.append(
        el("span", { class: `pill ${branch.parentId ? "" : "pill-accent"}` }, branch.parentId ? `层级 ${depth}` : "主支"),
        el("strong", {}, branch.title),
        el("span", { class: `pill ${branch.status === "accepted" ? "pill-ok" : branch.status === "trashed" ? "pill-err" : "pill-warn"}` }, BRANCH_STATUS_ZH[branch.status] || branch.status),
      );
      const r = el("div", { class: "row" });
      const bOpen = el("button", { type: "button", class: "small-button primary" }, "打开对话");
      bOpen.addEventListener("click", () => { st.activeBranchId = branch.id; st.drawer = "agent"; st.render(); });
      const bSub = el("button", { type: "button", class: "small-button" }, "+ 子分支");
      bSub.addEventListener("click", async () => {
        const res = await modalForm({
          title: `派生子分支（父级：${branch.title}）`,
          fields: [
            { key: "title", label: "子分支标题", required: true },
            { key: "goal", label: "分支目标", type: "textarea" },
          ],
          submitLabel: "创建",
        });
        if (!res) return;
        const br = await plugin?.store?.addBranch?.(proj.id, res.title.trim(), branch.id, res.goal.trim());
        if (br) st.activeBranchId = br.id;
        await st.reload();
      });
      const bEditBr = el("button", { type: "button", class: "small-button" }, "编辑");
      bEditBr.addEventListener("click", async () => {
        const res = await modalForm({
          title: "编辑分支信息",
          fields: [
            { key: "title", label: "分支标题", defaultValue: branch.title, required: true },
            { key: "goal", label: "分支目标", type: "textarea", defaultValue: branch.goal },
            {
              key: "status", label: "分支状态", type: "select", defaultValue: branch.status,
              options: [
                { value: "active", label: "进行中" },
                { value: "accepted", label: "已接纳" },
                { value: "parked", label: "已搁置" },
              ],
            },
          ],
          submitLabel: "保存",
        });
        if (!res) return;
        await plugin?.store?.updateBranch?.(proj.id, branch.id, { title: res.title.trim(), goal: res.goal.trim(), status: res.status as any });
        await st.reload();
      });
      const bSaveNote = el("button", { type: "button", class: "small-button" }, "存为 Zotero 笔记");
      bSaveNote.addEventListener("click", async () => {
        const body = `# ${branch.title}\n\n目标：${branch.goal || "未填写"}\n\n` + branch.messages.map((m) => `[${m.role}] ${m.content}`).join("\n\n");
        await createStandaloneZoteroNote(branch.title, body);
      });
      const bTrash = el("button", { type: "button", class: "small-button danger-btn" }, branch.status === "trashed" ? "恢复" : "回收");
      bTrash.addEventListener("click", async () => { await plugin?.store?.trashOrRestoreBranch?.(proj.id, branch.id, branch.status !== "trashed"); await st.reload(); });
      r.append(bOpen, bSub, bEditBr, bSaveNote, bTrash);
      if (branch.status === "trashed") {
        const bPerm = el("button", { type: "button", class: "small-button danger-btn" }, "彻底删除");
        bPerm.addEventListener("click", async () => {
          const ok = await modalConfirm({ title: "彻底删除分支", message: `确定永久删除分支「${branch.title}」及其子分支吗？`, confirmLabel: "彻底删除", danger: true });
          if (!ok) return;
          await plugin?.store?.deleteBranchPermanently?.(proj.id, branch.id);
          await st.reload();
        });
        r.appendChild(bPerm);
      }
      top.append(l, r);
      card.append(top, el("div", { style: "font-size:12px;color:var(--color-muted);" }, `${branch.goal || "未填写目标"} · ${branch.messages.length} 条消息 · ${branch.snapshots.length} 个快照 · ${relativeTimeZh(branch.updatedAt)}`));
      if (branch.snapshots.length) {
        const snap = branch.snapshots[branch.snapshots.length - 1];
        const sDet = el("details");
        sDet.append(
          el("summary", { style: "font-size:11.5px;color:var(--color-accent-strong);cursor:pointer;" }, `父级 SHA-256 快照（${snap.sha256.slice(0, 12)} · ${snap.bytes} B）`),
          el("pre", { class: "console-out", style: "max-height:150px;margin-top:4px;" }, snap.content),
        );
        card.appendChild(sDet);
      }
      if (branch.handoffs.length) {
        const hs = el("div", { class: "col", style: "gap:4px;" });
        for (const h of branch.handoffs) {
          const hRow = el("div", { class: "row", style: "gap:6px;font-size:11.5px;" });
          const stBadge = el("span", { class: "pill" }, "校验中…");
          hRow.append(
            el("span", { class: `pill ${h.decision === "accepted" ? "pill-ok" : "pill-warn"}` }, `交接：${h.fromBranchTitle}（${HANDOFF_STATUS_ZH[h.decision] || h.decision}）`),
            stBadge,
          );
          void plugin?.store?.checkHandoffStale?.(proj.id, h).then((chk: { stale: boolean; reasons: string[] }) => {
            stBadge.className = `pill ${chk.stale ? "pill-err" : "pill-ok"}`;
            stBadge.textContent = chk.stale ? "已过期" : "SHA-256 有效";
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
    const qIn = el("input", { type: "search", placeholder: "检索高亮文本、批注、标题…", style: "flex:1;" }) as HTMLInputElement;
    qIn.value = evSearch;
    const srcSel = el("select") as HTMLSelectElement;
    for (const [v, l] of [["all", "全部来源"], ["annotation", "PDF 批注"], ["clip", "剪藏"]] as const) {
      const o = el("option", { value: v }, l);
      if (evSource === v) o.selected = true;
      srcSel.appendChild(o);
    }
    const cSel = el("select") as HTMLSelectElement;
    for (const [v, l] of [["all", "全部颜色"], ["#ffd400", "黄色"], ["#ff6666", "红色"], ["#5fb236", "绿色"], ["#2ea8e5", "蓝色"], ["#a28ae5", "紫色"], ["#f19837", "橙色"]] as const) {
      const o = el("option", { value: v }, l);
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
        listWrap.appendChild(el("div", { class: "empty-state" }, "暂无匹配的 PDF 批注或剪藏。在 Zotero 阅读器选中文本并点击 ρ 按钮即可收录，或在「Zotero 文库」直接剪藏。"));
        return;
      }
      for (const e of filtered) {
        const cc = el("div", { class: "clip-card", style: `border-left-color:${e.color || "#5046c8"}` });
        if (e.text) cc.appendChild(el("div", { style: "white-space:pre-wrap;" }, e.text));
        if (e.comment) cc.appendChild(el("span", { class: "pill pill-warn", style: "white-space:normal;" }, e.comment));
        const foot = el("div", { class: "row", style: "justify-content:space-between;font-size:11.5px;color:var(--color-meta);" });
        foot.appendChild(el("span", {}, `[@${e.citationKey}]${e.pageLabel ? ` · 第 ${e.pageLabel} 页` : ""} · ${e.itemTitle.slice(0, 48)}`));
        const acts = el("div", { class: "row" });
        const bCopy = el("button", { type: "button", class: "small-button" }, "复制引文");
        bCopy.addEventListener("click", () => {
          copyText(`> ${e.text.replace(/\r?\n/g, "\n> ")}\n> — [@${e.citationKey}${e.pageLabel ? `, p.${e.pageLabel}` : ""}]`);
          st.toast("已复制引文块。");
        });
        const bJump = el("button", { type: "button", class: "small-button" }, "跳至 PDF");
        bJump.addEventListener("click", () => void openEvidenceInZotero(e));
        const bDraft = el("button", { type: "button", class: "small-button" }, "写入终稿");
        bDraft.addEventListener("click", async () => {
          const qTxt = `> ${e.text.replace(/\r?\n/g, "\n> ")}\n> — [@${e.citationKey}${e.pageLabel ? `, p.${e.pageLabel}` : ""}]\n\n`;
          await plugin?.store?.updateManuscript?.(proj.id, { content: proj.manuscript.content + qTxt });
          st.toast("已插入终稿末尾。");
        });
        acts.append(bCopy, bJump, bDraft);
        if (e.source === "clip") {
          const bDel = el("button", { type: "button", class: "small-button danger-btn" }, "删除");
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

    const bNote = el("button", { type: "button", class: "small-button verified-btn" }, "合成为 Zotero 笔记");
    bNote.addEventListener("click", async () => {
      const body = st.evidence.map((e) => `> ${e.text}\n— [@${e.citationKey}${e.pageLabel ? `, p.${e.pageLabel}` : ""}]${e.comment ? `\n批注：${e.comment}` : ""}`).join("\n\n");
      if (body) await createStandaloneZoteroNote(`${proj.name} — 证据汇总（${st.evidence.length}）`, body);
    });
    bar.append(qIn, srcSel, cSel, bNote);
    drawEv();
    inner.append(bar, listWrap);
  }

  scroll.appendChild(inner);
  stage.appendChild(scroll);
}
