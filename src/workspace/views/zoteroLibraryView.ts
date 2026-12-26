import {
  formatMarkdownCard,
  parseExtraIdentifiers,
  stripHtmlToText,
} from "../../core/index";
import type { ResearchProject } from "../../runtime/store";
import {
  AppState,
  copyText,
  el,
  getPlugin,
  getZotero,
  hydrateRawItem,
  HydratedPaper,
  listZoteroCollectionsTree,
  openEvidenceInZotero,
  resolveProjectItemKeys,
  safeField,
  ZoteroCollectionNode,
} from "../context";
import { L } from "../i18n";
import { icon } from "../icons";

let libQuery = "";
const selectedKeys = new Set<string>();
const collapsedColIds = new Set<number>();
const extractedFtCache = new Map<string, any>();

async function queryLibraryItems(proj: ResearchProject, collectionKey: string, query: string): Promise<HydratedPaper[]> {
  const z = getZotero();
  const libID = z?.Libraries?.userLibraryID;
  const q = query.trim().toLowerCase();

  let rawItems: any[] = [];
  if (collectionKey === "__linked__") {
    for (const k of resolveProjectItemKeys(proj)) {
      const it = z?.Items?.getByLibraryAndKey?.(libID, k);
      if (it && !it.deleted && it.isRegularItem?.()) rawItems.push(it);
    }
  } else if (collectionKey === "__unfiled__") {
    try {
      const all = (await loadAllRegularItems(z, libID)) || [];
      rawItems = all.filter((it) => {
        try {
          return !(it.getCollections?.() || []).length;
        } catch {
          return true;
        }
      });
    } catch {
      rawItems = [];
    }
  } else if (collectionKey !== "__all__") {
    try {
      const col = z?.Collections?.getByLibraryAndKey?.(libID, collectionKey);
      rawItems = (col?.getChildItems?.(false) || []).filter((it: any) => it && !it.deleted && it.isRegularItem?.());
    } catch {
      rawItems = [];
    }
  } else {
    rawItems = await loadAllRegularItems(z, libID);
  }

  const hydrated = rawItems
    .filter((it) => it && !it.deleted && it.isRegularItem?.())
    .map((it) => hydrateRawItem(it));

  if (!q) return hydrated.sort((a, b) => (b.year || "").localeCompare(a.year || "") || a.title.localeCompare(b.title, "zh-CN"));

  return hydrated.filter((p) => {
    const tags = (p.item.getTags?.() || []).map((t: any) => String(t.tag || "")).join(" ");
    const hay = `${p.title} ${p.authors} ${p.year} ${p.venue} ${p.DOI} ${p.PMID} ${p.citationKey} ${tags} ${p.abstractNote}`.toLowerCase();
    return hay.includes(q);
  });
}

async function loadAllRegularItems(z: any, libID: number): Promise<any[]> {
  const toArr = (v: any): any[] =>
    !v ? [] : Array.isArray(v) ? v : typeof v === "object" && typeof v[Symbol.iterator] === "function" ? Array.from(v) : typeof v === "object" ? Object.values(v) : [];
  if (z?.Search) {
    try {
      const s = new z.Search();
      s.libraryID = libID;
      s.addCondition("itemType", "isNot", "attachment");
      s.addCondition("itemType", "isNot", "note");
      s.addCondition("itemType", "isNot", "annotation");
      const ids = toArr(await s.search());
      if (ids.length) {
        const fetched = toArr(await Promise.resolve(z.Items.get(ids.slice(0, 400))));
        return fetched.filter((i: any) => i && !i.deleted && i.isRegularItem?.());
      }
    } catch {
      // fall through
    }
  }
  if (z?.Items?.getByLibrary) {
    try {
      const fetched = toArr(await Promise.resolve(z.Items.getByLibrary(libID)));
      return fetched.filter((i: any) => i && !i.deleted && i.isRegularItem?.());
    } catch {
      // fall through
    }
  }
  return [];
}

function isParentCollapsed(node: ZoteroCollectionNode, byId: Map<number, ZoteroCollectionNode>): boolean {
  let pid = node.parentID;
  const seen = new Set<number>();
  while (pid && !seen.has(pid)) {
    seen.add(pid);
    if (collapsedColIds.has(pid)) return true;
    pid = byId.get(pid)?.parentID ?? null;
  }
  return false;
}

export function renderZoteroLibraryView(stage: HTMLElement, proj: ResearchProject, st: AppState): void {
  const plugin = getPlugin();
  const z = getZotero();
  stage.textContent = "";

  const wrap = el("div", { class: "lib-shell" });
  const linkedSet = new Set(st.papers.map((p) => p.key));
  const linkedCols = new Set(proj.collectionKeys || []);
  const collections = listZoteroCollectionsTree();
  const colById = new Map(collections.map((c) => [c.id, c]));
  const hasChildren = new Set<number>();
  for (const c of collections) if (c.parentID) hasChildren.add(c.parentID);

  // LEFT PANE: Recursive Zotero Collections Tree
  const left = el("aside", { class: "lib-col-pane" });
  const lHead = el("div", { class: "lib-pane-head" });
  lHead.append(icon("book", 14.5), el("strong", {}, L("Zotero 分类", "Collections")));
  const lHeadActs = el("div", { class: "row", style: "gap:2px;margin-left:auto;" });
  const bSyncTree = el("button", { type: "button", class: "small-button verified-btn", title: L("立即同步 Rho-research 总目录与项目/分支子分类", "Sync Rho-research root, project, and branch collections") }, L("同步目录树", "Sync Tree"));
  bSyncTree.addEventListener("click", async () => {
    const res = await plugin?.zotero?.syncCollectionTree?.(true);
    if (res && !res.skipped) {
      st.toast(L(`已同步「${res.rootName}」：${res.projectCount} 项目 / ${res.branchCount} 分支`, `Synced "${res.rootName}": ${res.projectCount} project(s), ${res.branchCount} branch(es)`));
      await st.reload();
    }
  });
  const bRefCols = el("button", { type: "button", class: "icon-button", title: L("刷新文库与分类", "Refresh collections") });
  bRefCols.appendChild(icon("refresh", 13.5));
  bRefCols.addEventListener("click", () => renderZoteroLibraryView(stage, proj, st));
  lHeadActs.append(bSyncTree, bRefCols);
  lHead.appendChild(lHeadActs);
  left.appendChild(lHead);

  const colScroll = el("div", { class: "lib-col-scroll" });
  const mkScopeBtn = (key: string, label: string, icoName: Parameters<typeof icon>[0], count?: number) => {
    const btn = el("button", { type: "button", class: `lib-col-row${st.activeCollectionKey === key ? " active" : ""}` });
    btn.append(icon(icoName, 14), el("span", { class: "lib-col-name" }, label));
    if (count !== undefined) btn.appendChild(el("span", { class: "nav-row-count" }, String(count)));
    btn.addEventListener("click", () => {
      st.activeCollectionKey = key;
      st.selectedLibraryItemKey = null;
      renderZoteroLibraryView(stage, proj, st);
    });
    return btn;
  };

  colScroll.append(
    mkScopeBtn("__all__", L("我的文库（全部）", "My Library (All)"), "home"),
    mkScopeBtn("__linked__", L("当前项目已关联", "Linked to Project"), "check", st.papers.length),
    mkScopeBtn("__unfiled__", L("未分类条目", "Unfiled Items"), "folder"),
  );

  const rootInfo = plugin?.zotero?.getRootCollectionInfo?.();
  if (rootInfo?.key) {
    colScroll.appendChild(mkScopeBtn(rootInfo.key, `📁 ${rootInfo.name}`, "research"));
  }

  colScroll.appendChild(el("div", { class: "pop-label", style: "margin-top:8px;" }, L(`分类目录（${collections.length}）`, `Collections (${collections.length})`)));
  if (!collections.length) {
    colScroll.appendChild(el("p", { class: "nav-empty-note" }, z ? L("我的文库中暂无分类，可直接在「全部」浏览。", "No collections yet; browse My Library above.") : L("未连接到 Zotero 数据库。", "Not connected to Zotero.")));
  } else {
    const isUnderRhoRoot = (node: ZoteroCollectionNode): boolean => {
      if (!rootInfo?.id) return false;
      if (node.id === rootInfo.id) return true;
      let pid = node.parentID;
      const seen = new Set<number>();
      while (pid && !seen.has(pid)) {
        if (pid === rootInfo.id) return true;
        seen.add(pid);
        pid = colById.get(pid)?.parentID ?? null;
      }
      return false;
    };
    for (const c of collections) {
      if (isParentCollapsed(c, colById)) continue;
      const isLinked = linkedCols.has(c.key);
      const isRhoManaged = Boolean(
        isUnderRhoRoot(c) ||
        c.key === rootInfo?.key ||
        c.key === proj.zoteroCollectionKey ||
        proj.branches.some((b) => b.status !== "trashed" && b.zoteroCollectionKey === c.key),
      );
      const row = el("div", { class: `lib-col-line${st.activeCollectionKey === c.key ? " active" : ""}`, style: `padding-left:${4 + Math.min(c.depth * 13, 65)}px;` });
      if (hasChildren.has(c.id)) {
        const isCol = collapsedColIds.has(c.id);
        const tw = el("button", { type: "button", class: "lib-twisty", title: isCol ? L("展开子分类", "Expand") : L("收起子分类", "Collapse") }, isCol ? "▸" : "▾");
        tw.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (isCol) collapsedColIds.delete(c.id);
          else collapsedColIds.add(c.id);
          renderZoteroLibraryView(stage, proj, st);
        });
        row.appendChild(tw);
      } else {
        row.appendChild(el("span", { style: "width:14px;flex:none;" }));
      }
      const btn = el("button", { type: "button", class: "lib-col-btn", title: c.path });
      btn.append(icon("folder", 13.5), el("span", { class: "lib-col-name" }, c.name), el("span", { class: "nav-row-count" }, String(c.itemCount)));
      btn.addEventListener("click", () => {
        st.activeCollectionKey = c.key;
        st.selectedLibraryItemKey = null;
        renderZoteroLibraryView(stage, proj, st);
      });
      if (isRhoManaged) {
        row.append(btn, el("span", { class: "pill pill-accent", style: "font-size:10px;padding:0 5px;flex:none;" }, "Rho"));
      } else {
        const linkBtn = el("button", {
          type: "button",
          class: `lib-link-chip${isLinked ? " on" : ""}`,
          title: isLinked ? L("点击解除与当前项目的关联", "Unlink from active project") : L("点击将该分类关联到当前项目", "Link to active project"),
        }, isLinked ? L("已关联", "Linked") : L("关联", "Link"));
        linkBtn.addEventListener("click", async (ev) => {
          ev.stopPropagation();
          if (isLinked) {
            await plugin?.store?.unlinkCollectionFromProject?.(c.key, proj.id);
            st.toast(L(`已解除分类「${c.name}」关联`, `Unlinked "${c.name}"`));
          } else {
            await plugin?.store?.linkCollectionToProject?.(c.key, proj.id);
            st.toast(L(`已关联分类「${c.name}」到当前项目`, `Linked "${c.name}" to active project`));
          }
          await st.reload();
        });
        row.append(btn, linkBtn);
      }
      colScroll.appendChild(row);
    }
  }
  left.appendChild(colScroll);

  // CENTER PANE: Search + Batch Action Bar + Dense Item Rows
  const center = el("section", { class: "lib-list-pane" });
  const topBar = el("div", { class: "pane-toolbar" });
  const searchWrap = el("div", { class: "tool-search", style: "max-width:340px;" });
  const sInp = el("input", { type: "search", placeholder: L("搜索标题、作者、年份、DOI、PMID、标签…", "Search title, author, year, DOI, PMID, tag…") }) as HTMLInputElement;
  sInp.value = libQuery;
  searchWrap.append(icon("search", 13.5), sInp);

  const styleSel = el("select", { style: "max-width:205px;padding:3px 6px;font-size:12px;", title: L("CSL 引用格式", "CSL Citation Style") }) as HTMLSelectElement;
  const styles = plugin?.native?.listStyles?.() || [{ id: "http://www.zotero.org/styles/apa", title: "APA 7th" }];
  for (const s of styles) {
    const o = el("option", { value: s.id }, s.title);
    if (s.id === proj.manuscript.citationStyle) o.selected = true;
    styleSel.appendChild(o);
  }
  styleSel.addEventListener("change", async () => {
    await plugin?.store?.updateManuscript?.(proj.id, { citationStyle: styleSel.value });
    st.toast(L("已切换默认 CSL 引用格式。", "Updated default CSL citation style."));
  });

  const targetLbl = el("span", { class: "pill pill-accent", title: L("点击「插入」时的目标编辑器", "Target editor for inserts") },
    st.lastActiveEditor?.el.isConnected
      ? L(`插入目标：${st.lastActiveEditor.label}`, `Target: ${st.lastActiveEditor.label}`)
      : L("插入目标：终稿写作", "Target: Manuscript"),
  );
  topBar.append(searchWrap, styleSel, targetLbl);

  const batchBar = el("div", { class: "lib-batch-bar" });
  const selInfo = el("span", { style: "font-size:12px;color:var(--color-muted);margin-right:auto;" }, L("加载文献中…", "Loading items…"));
  const bAll = el("button", { type: "button", class: "small-button" }, L("全选", "All"));
  const bClr = el("button", { type: "button", class: "small-button" }, L("清空", "Clear"));
  const bJoin = el("button", { type: "button", class: "small-button verified-btn" }, L("加入项目", "Add to Project"));
  const bInsKey = el("button", { type: "button", class: "small-button" }, L("插入 [@key]", "Insert [@key]"));
  const bInsCsl = el("button", { type: "button", class: "small-button primary" }, L("插入 CSL 引文", "Insert CSL"));
  const bInsBib = el("button", { type: "button", class: "small-button" }, L("插入参考文献表", "Insert Bib"));
  const bMore = el("button", { type: "button", class: "small-button" }, L("复制 ▾", "Copy ▾"));
  batchBar.append(selInfo, bAll, bClr, bJoin, bInsKey, bInsCsl, bInsBib, bMore);

  const listWrap = el("div", { class: "lib-items-scroll" });
  center.append(topBar, batchBar, listWrap);

  // RIGHT PANE: Paper Full Inspector (Abstract, PDFs, Annotations, Notes)
  const right = el("aside", { class: "lib-detail-pane" });

  let currentPapers: HydratedPaper[] = [];
  const getChosenPapers = (): HydratedPaper[] => {
    if (selectedKeys.size > 0) {
      return currentPapers.filter((p) => selectedKeys.has(p.key));
    }
    const act = currentPapers.find((p) => p.key === st.selectedLibraryItemKey);
    return act ? [act] : [];
  };

  const updateCount = () => {
    selInfo.textContent = selectedKeys.size > 0
      ? L(`已勾选 ${selectedKeys.size} / ${currentPapers.length} 篇`, `${selectedKeys.size} / ${currentPapers.length} selected`)
      : L(`共 ${currentPapers.length} 篇文献（勾选或点击单篇即可引用）`, `${currentPapers.length} item(s) — select or click to cite`);
  };

  const drawDetail = (paper: HydratedPaper | null) => {
    right.textContent = "";
    if (!paper) {
      right.appendChild(el("div", { class: "empty-state", style: "margin:auto;" }, L("点击任意文献查看摘要、PDF 附件、高亮批注与子笔记。", "Select an item to inspect its abstract, PDFs, annotations, and notes.")));
      return;
    }
    const dScroll = el("div", { class: "lib-detail-scroll" });
    const inProj = linkedSet.has(paper.key);

    dScroll.appendChild(el("h3", { style: "font-size:15px;font-weight:700;line-height:1.4;" }, paper.title));
    dScroll.appendChild(el("div", { style: "font-size:12px;color:var(--color-muted);" }, `${paper.authors || L("未知作者", "Unknown")} · ${paper.year || L("无年份", "n.d.")}${paper.venue ? ` · ${paper.venue}` : ""}`));

    const metaPills = el("div", { class: "row", style: "gap:4px;" });
    metaPills.appendChild(el("span", { class: "pill pill-accent mono" }, `@${paper.citationKey}`));
    if (inProj) metaPills.appendChild(el("span", { class: "pill pill-ok" }, L("已在项目中", "In Project")));
    const ids = parseExtraIdentifiers(safeField(paper.item, "extra"));
    if (paper.DOI) metaPills.appendChild(el("span", { class: "pill mono" }, `DOI: ${paper.DOI}`));
    if (paper.PMID) metaPills.appendChild(el("span", { class: "pill mono" }, `PMID: ${paper.PMID}`));
    if (ids.PMCID) metaPills.appendChild(el("span", { class: "pill mono" }, ids.PMCID));
    if (ids.arXiv) metaPills.appendChild(el("span", { class: "pill mono" }, `arXiv: ${ids.arXiv}`));
    dScroll.appendChild(metaPills);

    const acts = el("div", { class: "row", style: "gap:5px;" });
    const bToggleProj = el("button", { type: "button", class: `small-button ${inProj ? "danger-btn" : "verified-btn"}` }, inProj ? L("移出项目", "Remove") : L("+ 加入项目", "+ Add"));
    bToggleProj.addEventListener("click", async () => {
      if (inProj) {
        await plugin?.store?.removeItemFromProject?.(paper.key, proj.id);
        st.toast(L("已移出当前项目。", "Removed from active project."));
      } else {
        await plugin?.store?.addItemsToProject?.([paper.key], proj.id);
        st.toast(L("已加入当前项目。", "Added to active project."));
      }
      await st.reload();
    });
    const bKey = el("button", { type: "button", class: "small-button" }, L("插入 [@key]", "Insert [@key]"));
    bKey.addEventListener("click", () => void st.insertIntoTargetEditor(`[@${paper.citationKey}]`, proj));
    const bCsl = el("button", { type: "button", class: "small-button primary" }, L("插入 CSL", "Insert CSL"));
    bCsl.addEventListener("click", async () => {
      const txt = plugin?.native?.formatCSL?.([paper.item], styleSel.value || proj.manuscript.citationStyle, "citation");
      if (txt) await st.insertIntoTargetEditor(txt, proj);
      else st.toast(L("未返回 CSL 引文。", "No CSL citation returned."));
    });
    const bLoc = el("button", { type: "button", class: "small-button" }, L("Zotero 定位", "Locate"));
    bLoc.addEventListener("click", () => z?.getActiveZoteroPane?.()?.selectItem?.(paper.id));
    acts.append(bToggleProj, bKey, bCsl, bLoc);
    dScroll.appendChild(acts);

    // Tags
    const tags = (paper.item.getTags?.() || []).map((t: any) => String(t.tag || "")).filter(Boolean);
    if (tags.length) {
      const tr = el("div", { class: "row", style: "gap:4px;" });
      for (const t of tags) tr.appendChild(el("span", { class: "pill" }, `# ${t}`));
      dScroll.appendChild(tr);
    }

    // Abstract
    if (paper.abstractNote) {
      dScroll.appendChild(el("div", { class: "field-label", style: "margin-top:6px;" }, L("摘要", "Abstract")));
      dScroll.appendChild(el("div", { class: "lib-abstract" }, paper.abstractNote));
    }

    // Attachments (PDF / snapshots)
    const attIDs: number[] = paper.item.getAttachments?.() || [];
    const atts = (attIDs.length ? z?.Items?.get?.(attIDs) || [] : []).filter((a: any) => a && !a.deleted);
    dScroll.appendChild(el("div", { class: "field-label", style: "margin-top:8px;" }, L(`附件（${atts.length}）`, `Attachments (${atts.length})`)));
    const allAnnotations: Array<{ att: any; ann: any }> = [];
    if (!atts.length) {
      dScroll.appendChild(el("div", { style: "font-size:12px;color:var(--color-meta);" }, L("暂无附件。", "No attachments.")));
    } else {
      for (const att of atts) {
        const aRow = el("div", { class: "row", style: "justify-content:space-between;padding:5px 8px;border:1px solid var(--color-divider);border-radius:7px;" });
        const aName = safeField(att, "title") || att.attachmentFilename || L("附件", "Attachment");
        aRow.appendChild(el("span", { style: "font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" }, aName));
        const bOpenPdf = el("button", { type: "button", class: "small-button" }, L("打开阅读器", "Open Reader"));
        bOpenPdf.addEventListener("click", () => {
          if (z?.Reader?.open) void z.Reader.open(att.id);
          else z?.getActiveZoteroPane?.()?.selectItem?.(att.id);
        });
        aRow.appendChild(bOpenPdf);
        dScroll.appendChild(aRow);
        for (const ann of att.getAnnotations?.() || []) {
          if (ann && !ann.deleted) allAnnotations.push({ att, ann });
        }
      }
    }

    // PDF Full-Text Extraction, Search & AI Deep Read Card
    const ftCard = el("div", { class: "pdf-ft-card", style: "margin-top:6px;" });
    const ftHead = el("div", { class: "row", style: "justify-content:space-between;gap:6px;" });
    ftHead.appendChild(el("strong", { style: "font-size:12px;" }, L("PDF 全文提取与关键词检索", "PDF Full-Text & Search")));
    const ftHeadBtns = el("div", { class: "row", style: "gap:4px;" });
    const bExtractFt = el("button", { type: "button", class: "small-button verified-btn" }, extractedFtCache.has(paper.key) ? L("重新提取全文", "Re-extract") : L("提取 / 读取全文", "Extract Full Text"));
    const bHarvestAll = el("button", { type: "button", class: "small-button", title: L("将此文献全部 PDF 批注一键收录至项目证据库", "Harvest all PDF annotations into project evidence") }, L("一键收批注", "Harvest Notes"));
    ftHeadBtns.append(bExtractFt, bHarvestAll);
    ftHead.appendChild(ftHeadBtns);
    ftCard.appendChild(ftHead);

    const ftBody = el("div", { class: "col", style: "gap:6px;" });
    ftCard.appendChild(ftBody);

    const renderFtBody = () => {
      ftBody.textContent = "";
      const ft = extractedFtCache.get(paper.key);
      if (!ft) {
        ftBody.appendChild(
          el("div", { style: "font-size:11.5px;color:var(--color-meta);" }, "点击「提取 / 读取全文」可直接调用 Zotero 全文索引与 PDFWorker 解析正文（未建索引亦可提取），支持全文内检索与一键送入智能体。"),
        );
        return;
      }
      if (!ft.text) {
        ftBody.appendChild(el("div", { style: "font-size:11.5px;color:var(--color-meta);" }, "该条目暂无可提取的 PDF 正文或摘要文本。"));
        return;
      }
      const srcZh =
        ft.source === "pdf-worker"
          ? "PDFWorker 实时解析"
          : ft.source === "fulltext-cache"
            ? "Zotero 全文索引"
            : "摘要与批注回退";
      ftBody.appendChild(
        el("div", { class: "row", style: "justify-content:space-between;font-size:11px;color:var(--color-verified-text);" },
          `✓ 已就绪 · ${ft.charCount} 字${ft.pageCount ? ` · 共 ${ft.pageCount} 页` : ""}（${srcZh}）`,
        ),
      );
      const qIn = el("input", {
        type: "search",
        placeholder: "在提取的全文中搜索关键词（如：乳酸 / mortality / 95% CI）…",
        style: "width:100%;padding:4px 8px;font-size:12px;",
      }) as HTMLInputElement;
      const hitWrap = el("div", { class: "col", style: "gap:5px;" });

      const drawHits = () => {
        hitWrap.textContent = "";
        const kw = qIn.value.trim();
        if (!kw) {
          hitWrap.appendChild(el("div", { class: "pdf-ft-box" }, ft.text.slice(0, 2800) + (ft.text.length > 2800 ? "\n\n…（输入上方关键词可精准检索全文任意位置）" : "")));
          return;
        }
        const lower = ft.text.toLowerCase();
        const kwLower = kw.toLowerCase();
        const matches: number[] = [];
        let pos = 0;
        while (matches.length < 10) {
          const idx = lower.indexOf(kwLower, pos);
          if (idx < 0) break;
          matches.push(idx);
          pos = idx + Math.max(1, kwLower.length);
        }
        if (!matches.length) {
          hitWrap.appendChild(el("div", { style: "font-size:11.5px;color:var(--color-meta);padding:4px 2px;" }, `全文中未找到「${kw}」。`));
          return;
        }
        for (const idx of matches) {
          const s = Math.max(0, idx - 58);
          const e = Math.min(ft.text.length, idx + kw.length + 72);
          const pre = (s > 0 ? "…" : "") + ft.text.slice(s, idx).replace(/\s+/g, " ");
          const mid = ft.text.slice(idx, idx + kw.length);
          const post = ft.text.slice(idx + kw.length, e).replace(/\s+/g, " ") + (e < ft.text.length ? "…" : "");
          const hit = el("div", { class: "pdf-ft-hit" });
          const line = el("div");
          line.append(document.createTextNode(pre), el("mark", {}, mid), document.createTextNode(post));
          const actRow = el("div", { class: "row", style: "justify-content:flex-end;gap:4px;" });
          const rawQuote = `${pre}${mid}${post}`;
          const bQuote = el("button", { type: "button", class: "small-button primary" }, "插入引文摘录");
          bQuote.addEventListener("click", () => {
            void st.insertIntoTargetEditor(`> ${rawQuote}\n> — [@${paper.citationKey}]\n\n`, proj);
          });
          actRow.appendChild(bQuote);
          hit.append(line, actRow);
          hitWrap.appendChild(hit);
        }
      };
      qIn.addEventListener("input", drawHits);
      drawHits();

      const ftActs = el("div", { class: "row", style: "gap:5px;" });
      const bToNote = el("button", { type: "button", class: "small-button" }, "摘录写入笔记");
      bToNote.addEventListener("click", async () => {
        const snippet = `\n\n### 全文摘录：${paper.title} [@${paper.citationKey}]\n> ${ft.text.replace(/\s+/g, " ").slice(0, 420)}…\n`;
        await plugin?.store?.updateProjectMeta?.(proj.id, { projectNotes: (proj.projectNotes || "").trimEnd() + snippet });
        st.toast("已将全文核心摘录追加到项目笔记！");
        await st.reload({ soft: true });
      });
      const bToAgent = el("button", { type: "button", class: "small-button primary" }, "送入智能体精读");
      bToAgent.addEventListener("click", async () => {
        const br = proj.branches.find((b) => b.id === st.activeBranchId) || proj.branches[0];
        if (br) {
          const payload = `**【PDF 全文精读载入：${paper.title} [@${paper.citationKey}]（${ft.charCount} 字）】**\n\n${ft.text.slice(0, 3800)}`;
          await plugin?.store?.appendBranchMessage?.(proj.id, br.id, "note", payload, [paper.key]);
          st.activeBranchId = br.id;
        }
        st.drawer = "agent";
        st.toast("已载入右侧智能体对话上下文！");
        await st.reload();
      });
      ftActs.append(bToNote, bToAgent);
      ftBody.append(qIn, hitWrap, ftActs);
    };

    bExtractFt.addEventListener("click", async () => {
      bExtractFt.disabled = true;
      bExtractFt.textContent = "提取中…";
      try {
        let ft = await plugin?.zotero?.extractFullText?.(paper.key, 30, extractedFtCache.has(paper.key));
        if (!ft) {
          const fallbackText = paper.abstractNote || "";
          ft = {
            itemKey: paper.key,
            title: paper.title,
            charCount: fallbackText.length,
            pageCount: 0,
            source: fallbackText ? "abstract-fallback" : "empty",
            text: fallbackText,
          };
        }
        extractedFtCache.set(paper.key, ft);
        bExtractFt.textContent = "重新提取全文";
        renderFtBody();
      } catch (err) {
        st.showError(`提取全文失败：${err}`);
        bExtractFt.textContent = "提取 / 读取全文";
      } finally {
        bExtractFt.disabled = false;
      }
    });

    bHarvestAll.addEventListener("click", async () => {
      const existing = new Set((proj.clips || []).map((c) => c.annotationKey).filter(Boolean));
      const harvested = plugin?.zotero?.harvestAnnotations?.(paper.key) || [];
      let count = 0;
      for (const ann of harvested) {
        if (ann.annotationKey && existing.has(ann.annotationKey)) continue;
        await plugin?.store?.addClip?.(ann, proj.id);
        count++;
      }
      st.toast(count > 0 ? `已收录 ${count} 条 PDF 批注到项目证据库！` : "该文献批注已全部在证据库中。");
      if (count > 0) await st.reload({ soft: true });
    });

    renderFtBody();
    dScroll.appendChild(ftCard);

    // Annotations
    dScroll.appendChild(el("div", { class: "field-label", style: "margin-top:8px;" }, L(`PDF 高亮与批注（${allAnnotations.length}）`, `PDF Annotations (${allAnnotations.length})`)));
    if (!allAnnotations.length) {
      dScroll.appendChild(el("div", { style: "font-size:12px;color:var(--color-meta);" }, L("暂无 PDF 高亮或批注。", "No PDF annotations yet.")));
    } else {
      for (const { att, ann } of allAnnotations) {
        const text = String(ann.annotationText || "");
        const comment = String(ann.annotationComment || "");
        const pageLabel = String(ann.annotationPageLabel || "");
        const color = String(ann.annotationColor || "#ffd400");
        const ac = el("div", { class: "clip-card", style: `padding:8px 10px;border-left-color:${color};` });
        if (text) ac.appendChild(el("div", { style: "font-size:12px;white-space:pre-wrap;" }, text));
        if (comment) ac.appendChild(el("span", { class: "pill pill-warn", style: "white-space:normal;" }, comment));
        const af = el("div", { class: "row", style: "justify-content:space-between;font-size:11px;color:var(--color-meta);" });
        af.appendChild(el("span", {}, pageLabel ? L(`第 ${pageLabel} 页`, `p. ${pageLabel}`) : L("高亮", "Highlight")));
        const aa = el("div", { class: "row", style: "gap:4px;" });
        const bJump = el("button", { type: "button", class: "small-button" }, L("跳转", "Open"));
        bJump.addEventListener("click", () => void openEvidenceInZotero({
          source: "annotation", id: ann.key, itemKey: paper.key, citationKey: paper.citationKey,
          itemTitle: paper.title, attachmentKey: att.key, attachmentID: att.id,
          annotationKey: ann.key, pageLabel, color, text, comment, createdAt: "",
        }));
        const bClip = el("button", { type: "button", class: "small-button verified-btn" }, L("剪藏", "Clip"));
        bClip.addEventListener("click", async () => {
          await plugin?.store?.addClip?.({
            itemKey: paper.key, citationKey: paper.citationKey, itemTitle: paper.title,
            attachmentKey: att.key, annotationKey: ann.key, pageLabel, color,
            type: String(ann.annotationType || "highlight"), text, comment,
          }, proj.id);
          st.toast(L("已剪藏到当前项目证据库。", "Clipped to project evidence."));
          await st.reload({ soft: true });
        });
        const bIns = el("button", { type: "button", class: "small-button primary" }, L("引用", "Cite"));
        bIns.addEventListener("click", () => {
          const quote = `> ${text.replace(/\r?\n/g, "\n> ")}\n> — [@${paper.citationKey}${pageLabel ? `, p.${pageLabel}` : ""}]${comment ? `\n> ${L("批注", "Note")}: ${comment}` : ""}\n\n`;
          void st.insertIntoTargetEditor(quote, proj);
        });
        aa.append(bJump, bClip, bIns);
        af.appendChild(aa);
        ac.appendChild(af);
        dScroll.appendChild(ac);
      }
    }

    // Child notes
    const noteIDs: number[] = paper.item.getNotes?.() || [];
    const notes = (noteIDs.length ? z?.Items?.get?.(noteIDs) || [] : []).filter((n: any) => n && !n.deleted);
    dScroll.appendChild(el("div", { class: "field-label", style: "margin-top:8px;" }, L(`子笔记（${notes.length}）`, `Child Notes (${notes.length})`)));
    if (!notes.length) {
      dScroll.appendChild(el("div", { style: "font-size:12px;color:var(--color-meta);" }, L("暂无子笔记。", "No child notes.")));
    } else {
      for (const n of notes) {
        const plain = stripHtmlToText(String(n.getNote?.() || ""));
        const nc = el("div", { class: "surface-card col", style: "padding:8px 10px;gap:5px;" });
        nc.appendChild(el("div", { style: "font-size:12px;white-space:pre-wrap;max-height:110px;overflow:auto;" }, plain));
        const nr = el("div", { class: "row", style: "justify-content:flex-end;gap:4px;" });
        const bCp = el("button", { type: "button", class: "small-button" }, L("复制", "Copy"));
        bCp.addEventListener("click", () => { copyText(plain); st.toast(L("已复制笔记文本。", "Note copied.")); });
        const bW = el("button", { type: "button", class: "small-button primary" }, L("写入编辑器", "Insert"));
        bW.addEventListener("click", () => void st.insertIntoTargetEditor(`${plain}\n— [@${paper.citationKey}]\n\n`, proj));
        nr.append(bCp, bW);
        nc.appendChild(nr);
        dScroll.appendChild(nc);
      }
    }

    right.appendChild(dScroll);
  };

  const drawItems = async () => {
    currentPapers = await queryLibraryItems(proj, st.activeCollectionKey, libQuery);
    listWrap.textContent = "";
    updateCount();

    if (!currentPapers.length) {
      listWrap.appendChild(el("div", { class: "empty-state", style: "padding:40px 20px;" },
        z ? "当前分类或搜索条件下暂无文献条目。" : "未检测到 Zotero 数据库连接，请在 Zotero 客户端内打开本插件。",
      ));
      drawDetail(null);
      return;
    }

    if (!st.selectedLibraryItemKey || !currentPapers.some((p) => p.key === st.selectedLibraryItemKey)) {
      st.selectedLibraryItemKey = currentPapers[0].key;
    }

    for (const p of currentPapers) {
      const isAct = p.key === st.selectedLibraryItemKey;
      const inProj = linkedSet.has(p.key);
      const row = el("div", { class: `lib-item-row${isAct ? " active" : ""}` });
      const cb = el("input", { type: "checkbox", title: "勾选用于批量加入/引用" }) as HTMLInputElement;
      cb.checked = selectedKeys.has(p.key);
      cb.addEventListener("click", (ev) => ev.stopPropagation());
      cb.addEventListener("change", () => {
        if (cb.checked) selectedKeys.add(p.key);
        else selectedKeys.delete(p.key);
        updateCount();
      });

      const body = el("div", { class: "lib-item-body" });
      const titleLine = el("div", { class: "row", style: "gap:6px;flex-wrap:nowrap;" });
      titleLine.appendChild(el("strong", { class: "lib-item-title" }, p.title));
      if (inProj) titleLine.appendChild(el("span", { class: "pill pill-ok", style: "flex:none;" }, L("项目内", "In Project")));
      const subLine = el("div", { class: "lib-item-sub" },
        `${p.authors || L("未知作者", "Unknown")} · ${p.year || L("无年份", "n.d.")}${p.venue ? ` · ${p.venue}` : ""} · @${p.citationKey}`,
      );
      const badges = el("div", { class: "row", style: "gap:4px;" });
      if (p.attCount) badges.appendChild(el("span", { class: "pill" }, L(`附件 ${p.attCount}`, `Files ${p.attCount}`)));
      if (p.annotCount) badges.appendChild(el("span", { class: "pill pill-warn" }, L(`批注 ${p.annotCount}`, `Annots ${p.annotCount}`)));
      if (p.noteCount) badges.appendChild(el("span", { class: "pill" }, L(`笔记 ${p.noteCount}`, `Notes ${p.noteCount}`)));
      const tags = (p.item.getTags?.() || []).slice(0, 2);
      for (const t of tags) badges.appendChild(el("span", { class: "pill pill-accent" }, String(t.tag || "")));
      body.append(titleLine, subLine, badges);

      const quickCite = el("button", { type: "button", class: "small-button", title: "直接插入 [@citeKey]" }, "[@key]");
      quickCite.addEventListener("click", (ev) => {
        ev.stopPropagation();
        void st.insertIntoTargetEditor(`[@${p.citationKey}]`, proj);
      });

      row.append(cb, body, quickCite);
      row.addEventListener("click", () => {
        st.selectedLibraryItemKey = p.key;
        listWrap.querySelectorAll(".lib-item-row").forEach((n) => n.classList.remove("active"));
        row.classList.add("active");
        drawDetail(p);
      });
      listWrap.appendChild(row);
    }

    drawDetail(currentPapers.find((p) => p.key === st.selectedLibraryItemKey) || null);
  };

  sInp.addEventListener("input", () => { libQuery = sInp.value; void drawItems(); });
  bAll.addEventListener("click", () => {
    for (const p of currentPapers) selectedKeys.add(p.key);
    void drawItems();
  });
  bClr.addEventListener("click", () => {
    selectedKeys.clear();
    void drawItems();
  });
  bJoin.addEventListener("click", async () => {
    const items = getChosenPapers();
    if (!items.length) { st.toast("请先勾选或选中至少一篇文献。"); return; }
    const added = await plugin?.store?.addItemsToProject?.(items.map((p) => p.key), proj.id);
    st.toast(added > 0 ? `已将 ${added} 篇文献加入当前项目。` : "所选文献已在当前项目中。");
    await st.reload();
  });
  bInsKey.addEventListener("click", () => {
    const items = getChosenPapers();
    if (!items.length) { st.toast("请先勾选或选中至少一篇文献。"); return; }
    const keys = items.map((p) => `@${p.citationKey}`).join("; ");
    void st.insertIntoTargetEditor(`[${keys}]`, proj);
  });
  bInsCsl.addEventListener("click", async () => {
    const items = getChosenPapers();
    if (!items.length) { st.toast("请先勾选或选中至少一篇文献。"); return; }
    const styleId = styleSel.value || proj.manuscript.citationStyle;
    const txt = plugin?.native?.formatCSL?.(items.map((p) => p.item), styleId, "citation");
    if (txt) await st.insertIntoTargetEditor(txt, proj);
    else st.toast("未返回 CSL 文内引用。");
  });
  bInsBib.addEventListener("click", async () => {
    const items = getChosenPapers();
    if (!items.length) { st.toast("请先勾选或选中至少一篇文献。"); return; }
    const styleId = styleSel.value || proj.manuscript.citationStyle;
    const txt = plugin?.native?.formatCSL?.(items.map((p) => p.item), styleId, "bibliography");
    if (txt) await st.insertIntoTargetEditor(`\n\n## 参考文献\n\n${txt}\n`, proj);
    else st.toast("未返回 CSL 参考文献表。");
  });
  bMore.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const items = getChosenPapers();
    if (!items.length) { st.toast("请先勾选或选中至少一篇文献。"); return; }
    const popRoot = document.getElementById("popover-root")!;
    popRoot.textContent = "";
    const bd = el("div", { class: "pop-backdrop" });
    const pop = el("div", { class: "nav-tools-pop", style: "width:190px;" });
    const r = bMore.getBoundingClientRect();
    pop.style.top = `${r.bottom + 4}px`;
    pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 200, r.left - 80))}px`;
    const addCopy = (lbl: string, fmt: "md" | "bibtex" | "json") => {
      const btn = el("button", { type: "button", class: "pop-item" }, lbl);
      btn.addEventListener("click", async () => {
        popRoot.textContent = "";
        const raw = items.map((p) => p.item);
        if (plugin?.native?.formatExport) {
          const out = await plugin.native.formatExport(raw, fmt, { collectionName: proj.name });
          copyText(out.content);
        } else if (fmt === "md") {
          copyText(items.map((p) => formatMarkdownCard({ ...p, id: p.id, key: p.key, libraryID: 1, libraryType: "user", itemType: "journalArticle", shortTitle: "", creators: [], date: p.year, publicationTitle: p.venue, journalAbbreviation: "", volume: "", issue: "", pages: "", publisher: "", PMCID: "", arXiv: "", ISBN: "", ISSN: "", url: "", language: "", extra: "", tags: [], collections: [], isNote: false, isAttachment: false })).join("\n\n"));
        }
        st.toast(`已复制 ${items.length} 篇文献（${fmt.toUpperCase()}）`);
      });
      pop.appendChild(btn);
    };
    addCopy("复制 Markdown 文献卡", "md");
    addCopy("复制 BibTeX 条目", "bibtex");
    addCopy("复制研究 JSON (v2)", "json");
    bd.addEventListener("click", () => { popRoot.textContent = ""; });
    popRoot.append(bd, pop);
  });

  wrap.append(left, center, right);
  stage.appendChild(wrap);
  void drawItems();
}
