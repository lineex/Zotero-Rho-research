import { ADDON_ID, ADDON_REF, getSettings, ICON_MONO } from "../constants";
import { buildCitationKey, extractYear, parseExtraIdentifiers } from "../core/index";
import { copyItemsFormatted } from "../exporters";
import { getString } from "../locale";
import { addClip, addItemsToProject, getActiveProject, getProjectsForItemKey } from "../runtime/store";
import { showToast } from "../toast";
import { harvestItemAnnotations } from "../zoteroBridge";
import { toggleSidePanel } from "./sidePanel";
import { openWorkbench } from "./workbench";

declare const Zotero: any;

let registeredPaneID: string | null = null;

function createEl(doc: Document, tag: string, className?: string, text?: string): HTMLElement {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function getItemCounts(item: any): { notes: number; annots: number; files: number } {
  if (!item?.isRegularItem?.()) return { notes: 0, annots: 0, files: 0 };
  const noteIDs: number[] = item.getNotes?.() || [];
  const attIDs: number[] = item.getAttachments?.() || [];
  let annots = 0;
  try {
    const atts: any[] = attIDs.length ? Zotero.Items.get(attIDs) || [] : [];
    for (const att of atts) {
      if (!att || att.deleted) continue;
      annots += (att.getAnnotations?.() || []).length;
    }
  } catch {
    annots = 0;
  }
  return { notes: noteIDs.length, annots, files: attIDs.length };
}

function safeField(item: any, field: string): string {
  try {
    return String(item.getField(field) || "");
  } catch {
    return "";
  }
}

export function registerItemPaneSection(): void {
  unregisterItemPaneSection();
  if (!getSettings().showItemPane) return;
  if (typeof Zotero.ItemPaneManager?.registerSection !== "function") return;

  try {
    registeredPaneID = Zotero.ItemPaneManager.registerSection({
      paneID: `${ADDON_REF}-item-section`,
      pluginID: ADDON_ID,
      header: {
        l10nID: `${ADDON_REF}-item-section-header`,
        icon: ICON_MONO,
      },
      sidenav: {
        l10nID: `${ADDON_REF}-item-section-sidenav`,
        icon: ICON_MONO,
      },
      sectionButtons: [
        {
          type: "rho-open",
          icon: "chrome://zotero/skin/16/universal/open-link.svg",
          l10nID: `${ADDON_REF}-item-section-open-tooltip`,
          onClick: () => openWorkbench(),
        },
      ],
      onRender: ({ body, item, setSectionSummary }: any) => {
        const doc = body.ownerDocument as Document;
        body.textContent = "";
        const wrap = createEl(doc, "div", "rho-pane-wrap");

        if (!item || !item.isRegularItem?.()) {
          wrap.appendChild(
            createEl(
              doc,
              "div",
              "rho-pane-empty",
              getString(
                "pane-no-item",
                undefined,
                "请选择一条常规文献以关联研究项目或快捷导出。",
              ),
            ),
          );
          body.appendChild(wrap);
          return;
        }

        const settings = getSettings();
        const extra = safeField(item, "extra");
        const ids = parseExtraIdentifiers(extra);
        const date = safeField(item, "date");
        const citeKey = buildCitationKey(
          {
            key: String(item.key || ""),
            creators: item.getCreators?.() || [],
            year: extractYear(date),
            date,
            title: safeField(item, "title"),
            extra,
          },
          settings.citeKeyFormat,
        );
        const counts = getItemCounts(item);
        const summary = getString(
          "pane-summary",
          { notes: counts.notes, annots: counts.annots, pdfs: counts.files },
          `${counts.notes} 笔记 · ${counts.annots} 批注 · ${counts.files} 附件`,
        );
        try {
          setSectionSummary?.(citeKey);
        } catch {
          // ignore
        }

        const projSlot = createEl(doc, "div", "rho-pane-status-row");
        projSlot.appendChild(
          createEl(doc, "span", "rho-pane-badge", getString("pane-native-badge", undefined, "原生工作台")),
        );
        wrap.appendChild(projSlot);

        const meta = createEl(doc, "div", "rho-pane-meta");
        meta.appendChild(createEl(doc, "span", "rho-pane-meta-label", getString("pane-citekey-label", undefined, "引用键")));
        meta.appendChild(createEl(doc, "span", "rho-pane-meta-val", `@${citeKey}`));

        const doi = safeField(item, "DOI") || ids.DOI;
        const idParts = [
          doi ? `DOI:${doi}` : "",
          ids.PMID ? `PMID:${ids.PMID}` : "",
          ids.PMCID ? ids.PMCID : "",
          ids.arXiv ? `arXiv:${ids.arXiv}` : "",
          `Key:${item.key}`,
        ].filter(Boolean);
        meta.appendChild(createEl(doc, "span", "rho-pane-meta-label", getString("pane-identifiers-label", undefined, "标识符")));
        meta.appendChild(createEl(doc, "span", "rho-pane-meta-val", idParts.join(" · ")));

        meta.appendChild(createEl(doc, "span", "rho-pane-meta-label", getString("pane-stats-label", undefined, "文献统计")));
        meta.appendChild(createEl(doc, "span", "rho-pane-meta-val", summary));
        wrap.appendChild(meta);

        const actions = createEl(doc, "div", "rho-pane-actions");
        const addBtn = (label: string, cls: string, onClick: () => void) => {
          const btn = createEl(doc, "button", `rho-pane-btn ${cls}`, label) as HTMLButtonElement;
          btn.type = "button";
          btn.addEventListener("click", onClick);
          actions.appendChild(btn);
        };

        addBtn(
          getString("pane-add-project", undefined, "+ 加入项目"),
          "rho-pane-btn-accent",
          () => {
            void addItemsToProject([item.key]).then((added) => {
              showToast(
                added > 0
                  ? getString("toast-added-project", { count: added }, `已添加 ${added} 条文献到当前研究项目。`)
                  : getString("toast-already-project", undefined, "所选文献已在当前研究项目中。"),
                "success",
              );
            });
          },
        );
        addBtn(
          getString("pane-open-workbench", undefined, "打开工作台"),
          "rho-pane-btn-primary",
          () => openWorkbench(),
        );
        addBtn(
          getString("pane-copy-json", undefined, "复制 JSON"),
          "",
          () => void copyItemsFormatted([item], "json"),
        );
        addBtn(
          getString("pane-copy-md", undefined, "复制 MD"),
          "",
          () => void copyItemsFormatted([item], "md"),
        );
        addBtn(
          getString("pane-copy-bib", undefined, "复制 BibTeX"),
          "",
          () => void copyItemsFormatted([item], "bibtex"),
        );
        addBtn(
          getString("pane-copy-citekey", undefined, "[@key]"),
          "",
          () => void copyItemsFormatted([item], "citekey"),
        );
        addBtn(
          "收录批注",
          "",
          () => {
            void (async () => {
              const proj = await getActiveProject();
              const existing = new Set((proj.clips || []).map((c) => c.annotationKey).filter(Boolean));
              let added = 0;
              for (const ann of harvestItemAnnotations(String(item.key))) {
                if (ann.annotationKey && existing.has(ann.annotationKey)) continue;
                await addClip(ann, proj.id);
                added++;
              }
              showToast(added > 0 ? `已收录 ${added} 条新批注到「${proj.name}」` : "暂无未收录的 PDF 批注。", "success");
            })();
          },
        );
        addBtn(
          "随行侧栏",
          "",
          () => toggleSidePanel(),
        );

        wrap.appendChild(actions);
        body.appendChild(wrap);
      },
      onAsyncRender: async ({ body, item }: any) => {
        if (!item?.isRegularItem?.()) return;
        const projects = await getProjectsForItemKey(item.key);
        const badge = body?.querySelector?.(".rho-pane-badge");
        if (!badge) return;
        if (projects.length) {
          badge.setAttribute("data-state", "ok");
          badge.textContent = projects.map((p) => p.name).join("，");
        } else {
          badge.setAttribute("data-state", "idle");
          badge.textContent = getString("pane-unlinked", undefined, "尚未关联项目");
        }
      },
    });
    Zotero.debug("Rho Research: native ItemPaneManager section registered");
  } catch (err) {
    Zotero.debug(`Rho Research: ItemPaneManager registration failed: ${err}`);
  }
}

export function unregisterItemPaneSection(): void {
  if (registeredPaneID) {
    try {
      Zotero.ItemPaneManager?.unregisterSection?.(registeredPaneID);
    } catch {
      // ignore
    }
    registeredPaneID = null;
  }
}
