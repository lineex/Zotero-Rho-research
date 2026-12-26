import { ADDON_REF, getEffectiveUiLang, getPref, PREFS_PREFIX, setPref } from "../constants";
import { buildCitationKey, extractYear } from "../core/index";
import { copyToClipboard } from "../exporters";
import {
  addClip,
  addItemsToProject,
  getActiveProject,
  loadWorkspace,
  setActiveProject,
  subscribeWorkspace,
  updateProjectMeta,
  upsertAnswer,
  upsertTask,
} from "../runtime/store";
import { showToast } from "../toast";
import { extractItemFullText, getLiveZoteroContext, harvestItemAnnotations } from "../zoteroBridge";
import { openWorkbench } from "./workbench";

declare const Zotero: any;

const PANEL_ID = `${ADDON_REF}-docked-copilot`;
const SPLITTER_ID = `${ADDON_REF}-docked-splitter`;
const OPEN_PREF = `${PREFS_PREFIX}.sidePanelOpen`;

const windowCleanup = new WeakMap<any, () => void>();

function safeField(item: any, field: string): string {
  try {
    return String(item.getField(field) || "");
  } catch {
    return "";
  }
}

export function isSidePanelOpen(): boolean {
  return Boolean(getPref(OPEN_PREF, false));
}

export function toggleSidePanel(win?: any): void {
  const targetWin = win || Zotero.getMainWindow?.();
  if (!targetWin) return;
  const next = !isSidePanelOpen();
  setPref(OPEN_PREF, next);
  Zotero.getMainWindows?.().forEach((w: any) => syncSidePanelVisibility(w));
}

export function syncSidePanelVisibility(win: any): void {
  if (!win?.document) return;
  let panel = win.document.getElementById(PANEL_ID);
  let splitter = win.document.getElementById(SPLITTER_ID);
  const open = isSidePanelOpen();
  if (open && !panel) {
    attachSidePanel(win);
    panel = win.document.getElementById(PANEL_ID);
    splitter = win.document.getElementById(SPLITTER_ID);
  }
  if (panel) panel.hidden = !open;
  if (splitter) splitter.hidden = !open;
}

export function attachSidePanel(win: any): void {
  if (!win?.document || win.document.getElementById(PANEL_ID)) return;
  const doc = win.document as Document;
  const contextPane = doc.getElementById("zotero-context-pane") || doc.getElementById("zotero-item-pane-content")?.parentElement;
  const parentRow = contextPane?.parentElement;
  if (!parentRow) return;

  const createXul = (tag: string) =>
    (doc as any).createXULElement ? (doc as any).createXULElement(tag) : doc.createElement(tag);
  const h = (tag: string, cls?: string, text?: string) => {
    const node = doc.createElementNS("http://www.w3.org/1999/xhtml", tag) as HTMLElement;
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const splitter = createXul("splitter");
  splitter.setAttribute("id", SPLITTER_ID);
  splitter.className = "zotero-splitter";
  splitter.hidden = !isSidePanelOpen();

  const box = createXul("vbox");
  box.setAttribute("id", PANEL_ID);
  box.setAttribute("width", "316");
  box.style.cssText =
    "width:316px;min-width:264px;max-width:520px;overflow:hidden;border-inline-start:1px solid var(--material-border, rgba(128,128,128,0.22));background:var(--material-background, #fafbfc);";
  box.hidden = !isSidePanelOpen();

  const root = h("div", "rho-dock-root");
  box.appendChild(root);
  parentRow.append(splitter, box);

  let rendering = false;
  const render = async () => {
    if (rendering || box.hidden) return;
    rendering = true;
    try {
      const ws = await loadWorkspace();
      const proj = await getActiveProject();
      const live = getLiveZoteroContext();
      const en = getEffectiveUiLang() === "en";
      const t = (zh: string, enStr: string) => (en ? enStr : zh);
      root.textContent = "";

      // Header
      const head = h("div", "rho-dock-head");
      const titleRow = h("div", "rho-dock-title-row");
      titleRow.append(
        h("strong", "rho-dock-brand", t("ρ Rho 随行侧栏", "ρ Rho Copilot")),
      );
      const headBtns = h("div", "rho-dock-head-btns");
      const bFull = h("button", "rho-pane-btn rho-pane-btn-primary", t("完整工作台", "Workbench")) as HTMLButtonElement;
      bFull.type = "button";
      bFull.addEventListener("click", () => openWorkbench());
      const bHide = h("button", "rho-pane-btn", "×") as HTMLButtonElement;
      bHide.type = "button";
      bHide.title = t("收起 Rho 随行侧栏 (Alt+Shift+S)", "Hide Rho Copilot Sidebar (Alt+Shift+S)");
      bHide.style.padding = "3px 7px";
      bHide.addEventListener("click", () => toggleSidePanel(win));
      headBtns.append(bFull, bHide);
      titleRow.appendChild(headBtns);
      head.appendChild(titleRow);

      // Project selector
      const pSel = h("select", "rho-dock-select") as HTMLSelectElement;
      for (const p of ws.projects) {
        const opt = h("option", "", t(`${p.name}（${p.itemKeys.length} 文献）`, `${p.name} (${p.itemKeys.length} papers)`)) as HTMLOptionElement;
        opt.value = p.id;
        if (p.id === proj.id) opt.selected = true;
        pSel.appendChild(opt);
      }
      pSel.addEventListener("change", async () => {
        await setActiveProject(pSel.value);
        void render();
      });
      head.appendChild(pSel);
      root.appendChild(head);

      const scroll = h("div", "rho-dock-scroll");

      // 1. Live Zotero Focus Card (Active Reader PDF or Selected Library Items)
      const ctxCard = h("div", "rho-dock-card");
      const focusKey = live.readerItemKey || live.selectedKeys[0] || null;
      const focusTitle = live.readerTitle
        ? t(`正在阅读：${live.readerTitle}`, `Reading: ${live.readerTitle}`)
        : live.selectedCount > 1
          ? t(`已选中 ${live.selectedCount} 篇文献`, `${live.selectedCount} items selected`)
          : live.selectedTitles[0]
            ? t(`当前条目：${live.selectedTitles[0]}`, `Selected: ${live.selectedTitles[0]}`)
            : t("在 Zotero 中选中条目或打开 PDF 即可联动", "Select an item or open a PDF in Zotero");
      ctxCard.appendChild(h("div", "rho-dock-section-lbl", live.readerItemKey ? t("PDF 阅读器实时联动", "Live PDF Reader") : t("Zotero 当前焦点", "Active Zotero Focus")));
      ctxCard.appendChild(h("div", "rho-dock-focus-title", focusTitle));

      if (focusKey || live.selectedKeys.length) {
        const targetKeys = live.readerItemKey ? [live.readerItemKey] : live.selectedKeys;
        const allInProj = targetKeys.every((k) => proj.itemKeys.includes(k));
        const grid = h("div", "rho-pane-actions");

        const bJoin = h("button", `rho-pane-btn ${allInProj ? "" : "rho-pane-btn-accent"}`, allInProj ? t("✓ 已在当前项目", "✓ In Project") : t(`+ 加入项目 (${targetKeys.length})`, `+ Add (${targetKeys.length})`)) as HTMLButtonElement;
        bJoin.type = "button";
        bJoin.addEventListener("click", async () => {
          const added = await addItemsToProject(targetKeys, proj.id);
          showToast(
            added > 0
              ? t(`已将 ${added} 篇文献加入「${proj.name}」`, `Added ${added} item(s) to "${proj.name}"`)
              : t("文献已在当前项目中。", "Items are already in this project."),
            "success",
          );
          void render();
        });

        const bKey = h("button", "rho-pane-btn", t("复制 [@key]", "Copy [@key]")) as HTMLButtonElement;
        bKey.type = "button";
        bKey.addEventListener("click", () => {
          const libID = Zotero.Libraries.userLibraryID;
          const keys = targetKeys
            .map((k) => Zotero.Items.getByLibraryAndKey(libID, k))
            .filter(Boolean)
            .map((it: any) => {
              const d = safeField(it, "date");
              return `@${buildCitationKey({ key: it.key, creators: it.getCreators?.() || [], year: extractYear(d), date: d, title: safeField(it, "title"), extra: safeField(it, "extra") })}`;
            });
          if (keys.length) {
            copyToClipboard(`[${keys.join("; ")}]`);
            showToast(t(`已复制 [${keys.join("; ")}]`, `Copied [${keys.join("; ")}]`), "success");
          }
        });

        const bHarvest = h("button", "rho-pane-btn", t("一键收录批注", "Harvest Notes")) as HTMLButtonElement;
        bHarvest.type = "button";
        bHarvest.addEventListener("click", async () => {
          let total = 0;
          const existingAnnKeys = new Set((proj.clips || []).map((c) => c.annotationKey).filter(Boolean));
          for (const k of targetKeys) {
            for (const ann of harvestItemAnnotations(k)) {
              if (ann.annotationKey && existingAnnKeys.has(ann.annotationKey)) continue;
              await addClip(ann, proj.id);
              total++;
            }
          }
          showToast(
            total > 0
              ? t(`已收录 ${total} 条新 PDF 批注到证据库！`, `Harvested ${total} new PDF annotation(s)!`)
              : t("暂无未收录的新批注。", "No new annotations to harvest."),
            "success",
          );
          void render();
        });

        const bFt = h("button", "rho-pane-btn", t("提取 PDF 全文", "Extract PDF")) as HTMLButtonElement;
        bFt.type = "button";
        bFt.addEventListener("click", async () => {
          if (!focusKey) return;
          bFt.textContent = t("提取中…", "Extracting…");
          const ft = await extractItemFullText(focusKey, 25);
          bFt.textContent = t("提取 PDF 全文", "Extract PDF");
          if (!ft.text) {
            showToast(t("该条目暂无可提取的 PDF 文本或摘要。", "No extractable PDF text or abstract."), "info");
            return;
          }
          const preview = ft.text.replace(/\s+/g, " ").slice(0, 320);
          const snippet = `\n\n### ${t("全文摘录", "Full-Text Excerpt")}: ${ft.title} (${ft.charCount})\n> ${preview}…\n`;
          await updateProjectMeta(proj.id, { projectNotes: (proj.projectNotes || "").trimEnd() + snippet });
          showToast(t(`已提取 ${ft.charCount} 字并写入项目笔记摘要！`, `Extracted ${ft.charCount} chars to project notes!`), "success");
        });

        grid.append(bJoin, bKey, bHarvest, bFt);
        ctxCard.appendChild(grid);
      }
      scroll.appendChild(ctxCard);

      // 2. Quick Flash-Note / Conclusion Capture
      const capCard = h("div", "rho-dock-card");
      capCard.appendChild(h("div", "rho-dock-section-lbl", t("随手速记（直写项目笔记 / 结论）", "Quick Capture (Notes / Findings)")));
      const ta = h("textarea", "rho-dock-textarea") as HTMLTextAreaElement;
      ta.placeholder = t("阅读文献时随手记录灵感、证据摘录或核实结论…", "Capture insights, evidence excerpts, or verified findings…");
      const capBtns = h("div", "rho-pane-actions");
      const bToNote = h("button", "rho-pane-btn rho-pane-btn-primary", t("追加到项目笔记", "Append to Notes")) as HTMLButtonElement;
      bToNote.type = "button";
      bToNote.addEventListener("click", async () => {
        const txt = ta.value.trim();
        if (!txt) return;
        const stamp = new Date().toTimeString().slice(0, 5);
        await updateProjectMeta(proj.id, {
          projectNotes: `${(proj.projectNotes || "").trimEnd()}\n\n- **[${stamp}]** ${txt}\n`,
        });
        ta.value = "";
        showToast(t("已追加到 project-notes.md", "Appended to project-notes.md"), "success");
      });
      const bToAns = h("button", "rho-pane-btn", t("存为核实结论", "Save Finding")) as HTMLButtonElement;
      bToAns.type = "button";
      bToAns.addEventListener("click", async () => {
        const txt = ta.value.trim();
        if (!txt) return;
        await upsertAnswer(proj.id, {
          question: focusTitle.slice(0, 60) || t("阅读速记结论", "Quick Reading Finding"),
          answer: txt,
          status: "verified",
        });
        ta.value = "";
        showToast(t("已存入项目「最新结论」看板", "Saved to Latest Findings board"), "success");
      });
      capBtns.append(bToNote, bToAns);
      capCard.append(ta, capBtns);
      scroll.appendChild(capCard);

      // 3. Project Tasks Quick Checklist
      const tkCard = h("div", "rho-dock-card");
      tkCard.appendChild(h("div", "rho-dock-section-lbl", t(`研究待办 (${proj.tasks.filter((t) => t.status !== "done").length}/${proj.tasks.length})`, `Tasks (${proj.tasks.filter((t) => t.status !== "done").length}/${proj.tasks.length})`)));
      for (const tk of proj.tasks.slice(0, 6)) {
        const row = h("label", "rho-dock-task");
        const cb = h("input") as HTMLInputElement;
        cb.type = "checkbox";
        cb.checked = tk.status === "done";
        cb.addEventListener("change", async () => {
          await upsertTask(proj.id, { ...tk, status: cb.checked ? "done" : "todo" });
          void render();
        });
        const sp = h("span", "", tk.title);
        if (tk.status === "done") sp.style.cssText = "text-decoration:line-through;opacity:0.6;";
        row.append(cb, sp);
        tkCard.appendChild(row);
      }
      scroll.appendChild(tkCard);

      root.appendChild(scroll);
    } catch (err) {
      Zotero.debug(`Rho docked sidebar render error: ${err}`);
    } finally {
      rendering = false;
    }
  };

  let debounceT: any = null;
  const scheduleRender = () => {
    if (box.hidden) return;
    if (debounceT) clearTimeout(debounceT);
    debounceT = setTimeout(() => void render(), 180);
  };

  const onSelect = () => scheduleRender();
  win.addEventListener("select", onSelect, true);
  win.addEventListener("TabSelect", onSelect, true);
  const unsub = subscribeWorkspace(() => scheduleRender());

  windowCleanup.set(win, () => {
    if (debounceT) clearTimeout(debounceT);
    win.removeEventListener("select", onSelect, true);
    win.removeEventListener("TabSelect", onSelect, true);
    try { unsub(); } catch {}
  });

  if (isSidePanelOpen()) void render();
}

export function removeSidePanel(win: any): void {
  const clean = windowCleanup.get(win);
  if (clean) {
    clean();
    windowCleanup.delete(win);
  }
  win?.document?.getElementById?.(PANEL_ID)?.remove?.();
  win?.document?.getElementById?.(SPLITTER_ID)?.remove?.();
}
