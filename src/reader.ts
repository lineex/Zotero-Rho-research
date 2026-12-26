import { ADDON_ID, getSettings } from "./constants";
import { buildCitationKey, extractYear, formatClipMarkdown } from "./core/index";
import { copyToClipboard } from "./exporters";
import { getString } from "./locale";
import { addClip, getActiveProject } from "./runtime/store";
import { showToast } from "./toast";
import { openWorkbench } from "./ui/workbench";
import { harvestItemAnnotations } from "./zoteroBridge";

declare const Zotero: any;

type ReaderHandler = (ev: any) => void | Promise<void>;

let popupHandler: ReaderHandler | null = null;
let annotMenuHandler: ReaderHandler | null = null;
let sidebarHeaderHandler: ReaderHandler | null = null;

function safeField(item: any, field: string): string {
  try {
    return String(item.getField(field) || "");
  } catch {
    return "";
  }
}

function resolveReaderParent(reader: any): { att: any | null; parent: any | null; citationKey: string } {
  const att = reader?._item || (reader?.itemID ? Zotero.Items.get(reader.itemID) : null);
  const parent = att?.parentItemID ? Zotero.Items.get(att.parentItemID) : att;
  const settings = getSettings();
  const target = parent || att;
  const date = target ? safeField(target, "date") : "";
  const citationKey = target
    ? buildCitationKey(
        {
          key: String(target.key || ""),
          creators: target.getCreators?.() || [],
          year: extractYear(date),
          date,
          title: safeField(target, "title"),
          extra: safeField(target, "extra"),
        },
        settings.citeKeyFormat,
      )
    : "";
  return { att, parent, citationKey };
}

async function sendClip(
  reader: any,
  ann: { text?: string; comment?: string; pageLabel?: string; color?: string; type?: string; key?: string },
  saveNative: boolean,
): Promise<void> {
  const { att, parent, citationKey } = resolveReaderParent(reader);
  const md = formatClipMarkdown({
    citationKey,
    itemKey: parent?.key,
    itemTitle: parent ? safeField(parent, "title") : undefined,
    attachmentKey: att?.key,
    annotationKey: ann.key,
    pageLabel: ann.pageLabel,
    color: ann.color,
    type: ann.type,
    text: ann.text || "",
    comment: ann.comment,
  });
  copyToClipboard(md);

  if (saveNative) {
    try {
      await addClip({
        itemKey: String(parent?.key || ""),
        citationKey,
        itemTitle: parent ? safeField(parent, "title") : "",
        attachmentKey: String(att?.key || ""),
        annotationKey: String(ann.key || ""),
        pageLabel: String(ann.pageLabel || ""),
        color: String(ann.color || "#5046c8"),
        type: String(ann.type || "highlight"),
        text: String(ann.text || ""),
        comment: String(ann.comment || ""),
      });
      showToast(
        getString("toast-clip-saved", undefined, "剪藏已存入当前项目并复制。"),
        "success",
      );
      return;
    } catch (err) {
      showToast(
        getString("toast-export-error", { reason: String(err) }, `操作失败：${err}`),
        "error",
        5000,
      );
      return;
    }
  }
  showToast(
    getString("toast-clip-copied", undefined, "剪藏已复制为 Markdown。"),
    "success",
  );
}

export function registerReaderIntegrations(): void {
  unregisterReaderIntegrations();
  if (!getSettings().enableReaderActions) return;
  if (typeof Zotero.Reader?.registerEventListener !== "function") return;

  popupHandler = ({ reader, doc, params, append }: any) => {
    try {
      const ann = params?.annotation;
      if (!ann?.text) return;
      const btn = doc.createElement("button");
      btn.className = "toolbar-button";
      btn.title = getString("reader-clip-tooltip", undefined, "剪藏选中内容到 Zotero-Rho-research 项目");
      btn.textContent = "ρ";
      btn.style.cssText =
        "min-width:26px;height:24px;padding:0 6px;border-radius:5px;font-weight:700;font-family:Georgia,serif;color:#5046c8;background:rgba(80,70,200,0.1);border:1px solid rgba(80,70,200,0.3);cursor:pointer;margin-inline-start:4px;";
      btn.addEventListener("click", (ev: Event) => {
        ev.preventDefault();
        ev.stopPropagation();
        void sendClip(
          reader,
          {
            text: String(ann.text || ""),
            comment: String(ann.comment || ""),
            pageLabel: String(ann.pageLabel || ""),
            color: String(ann.color || ""),
            type: String(ann.type || "highlight"),
            key: ann.id ? String(ann.id) : undefined,
          },
          true,
        );
      });
      append(btn);
    } catch (err) {
      Zotero.debug(`Rho Reader popup error: ${err}`);
    }
  };

  annotMenuHandler = ({ reader, params, append }: any) => {
    try {
      const ids: string[] = Array.isArray(params?.ids) ? params.ids : [];
      if (!ids.length) return;
      const libID = reader?._item?.libraryID ?? Zotero.Libraries.userLibraryID;
      const loadSelected = () =>
        ids
          .map((key) => Zotero.Items.getByLibraryAndKey(libID, key))
          .filter((item) => item && !item.deleted);

      append({
        label: getString("reader-send-annotation", undefined, "剪藏到当前 Zotero-Rho-research 项目"),
        onCommand: async () => {
          for (const annItem of loadSelected()) {
            await sendClip(
              reader,
              {
                text: String(annItem.annotationText || ""),
                comment: String(annItem.annotationComment || ""),
                pageLabel: String(annItem.annotationPageLabel || ""),
                color: String(annItem.annotationColor || ""),
                type: String(annItem.annotationType || "highlight"),
                key: String(annItem.key || ""),
              },
              true,
            );
          }
        },
      });
      append({
        label: getString("reader-copy-annotation", undefined, "复制批注为 Markdown"),
        onCommand: async () => {
          const items = loadSelected();
          const { att, parent, citationKey } = resolveReaderParent(reader);
          const blocks = items.map((annItem) =>
            formatClipMarkdown({
              citationKey,
              itemKey: parent?.key,
              itemTitle: parent ? safeField(parent, "title") : undefined,
              attachmentKey: att?.key,
              annotationKey: String(annItem.key || ""),
              pageLabel: String(annItem.annotationPageLabel || ""),
              color: String(annItem.annotationColor || ""),
              type: String(annItem.annotationType || "highlight"),
              text: String(annItem.annotationText || ""),
              comment: String(annItem.annotationComment || ""),
            }),
          );
          if (blocks.length) {
            copyToClipboard(blocks.join("\n---\n\n"));
            showToast(
              getString("toast-clip-copied", undefined, "剪藏已复制为 Markdown。"),
              "success",
            );
          }
        },
      });
    } catch (err) {
      Zotero.debug(`Rho Reader context menu error: ${err}`);
    }
  };

  sidebarHeaderHandler = ({ reader, doc, append }: any) => {
    try {
      const bar = doc.createElement("div");
      bar.style.cssText =
        "display:flex;align-items:center;gap:5px;padding:4px 8px;border-bottom:1px solid rgba(128,128,128,0.18);font-size:11.5px;";
      const syncBtn = doc.createElement("button");
      syncBtn.textContent = "ρ 收录全部批注";
      syncBtn.title = "将当前 PDF 的全部高亮与批注同步收录到当前 Rho 研究项目";
      syncBtn.style.cssText =
        "flex:1;padding:3px 7px;border-radius:5px;border:1px solid rgba(80,70,200,0.32);background:rgba(80,70,200,0.09);color:#5046c8;font-weight:600;cursor:pointer;font-size:11px;";
      syncBtn.addEventListener("click", async () => {
        const { parent } = resolveReaderParent(reader);
        if (!parent?.key) return;
        const proj = await getActiveProject();
        const existing = new Set((proj.clips || []).map((c) => c.annotationKey).filter(Boolean));
        let added = 0;
        for (const ann of harvestItemAnnotations(String(parent.key))) {
          if (ann.annotationKey && existing.has(ann.annotationKey)) continue;
          await addClip(ann, proj.id);
          added++;
        }
        showToast(added > 0 ? `已同步收录 ${added} 条批注到「${proj.name}」` : "全部批注已在当前项目证据库中。", "success");
      });
      const openBtn = doc.createElement("button");
      openBtn.textContent = "工作台";
      openBtn.style.cssText =
        "padding:3px 7px;border-radius:5px;border:1px solid rgba(128,128,128,0.28);background:transparent;cursor:pointer;font-size:11px;";
      openBtn.addEventListener("click", () => openWorkbench());
      bar.append(syncBtn, openBtn);
      append(bar);
    } catch (err) {
      Zotero.debug(`Rho Reader sidebar header error: ${err}`);
    }
  };

  try {
    Zotero.Reader.registerEventListener("renderTextSelectionPopup", popupHandler, ADDON_ID);
    Zotero.Reader.registerEventListener("createAnnotationContextMenu", annotMenuHandler, ADDON_ID);
    Zotero.Reader.registerEventListener("renderSidebarAnnotationHeader", sidebarHeaderHandler, ADDON_ID);
  } catch (err) {
    Zotero.debug(`Rho Research: Reader registration failed: ${err}`);
  }
}

export function unregisterReaderIntegrations(): void {
  try {
    if (popupHandler) {
      Zotero.Reader?.unregisterEventListener?.("renderTextSelectionPopup", popupHandler);
      popupHandler = null;
    }
    if (annotMenuHandler) {
      Zotero.Reader?.unregisterEventListener?.("createAnnotationContextMenu", annotMenuHandler);
      annotMenuHandler = null;
    }
    if (sidebarHeaderHandler) {
      Zotero.Reader?.unregisterEventListener?.("renderSidebarAnnotationHeader", sidebarHeaderHandler);
      sidebarHeaderHandler = null;
    }
  } catch {
    // ignore
  }
}
