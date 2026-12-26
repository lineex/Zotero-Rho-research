import type { ResearchProject } from "../../runtime/store";
import {
  AppState,
  el,
  getPlugin,
  openEvidenceInZotero,
} from "../context";
import { handoffStatusLabel, L, mediaStatusLabel } from "../i18n";
import { modalPrompt } from "../modal";
import { renderDocxTab, renderMediaTab } from "./studioView";

export function renderReviewView(stage: HTMLElement, proj: ResearchProject, st: AppState): void {
  const plugin = getPlugin();
  stage.textContent = "";
  const scroll = el("div", { class: "page-scroll" });
  const inner = el("div", { class: "page-inner", style: "gap:14px;" });

  const allHandoffs = proj.branches.flatMap((b) =>
    (b.handoffs || []).map((h) => ({ parent: b, handoff: h })),
  );
  const docxCount = st.files.filter((f) => f.kind === "docx").length;

  inner.appendChild(el("h1", { style: "font-size:22px;font-weight:700;" }, L("审阅", "Review")));

  const subtabs = el("div", { class: "subtabs" });
  for (const [k, zh, en] of [
    ["docx", `DOCX 修订审阅（${docxCount}）`, `DOCX Revisions (${docxCount})`],
    ["handoffs", `分支交接审阅（${allHandoffs.length}）`, `Branch Handoffs (${allHandoffs.length})`],
    ["media", `图片区域批注（${proj.mediaAnnotations.length}）`, `Figure Notes (${proj.mediaAnnotations.length})`],
    ["clips", `PDF 证据核对（${st.evidence.length}）`, `PDF Evidence (${st.evidence.length})`],
  ] as const) {
    const b = el("button", { type: "button", class: `subtab${st.reviewTab === k ? " active" : ""}` }, L(zh, en));
    b.addEventListener("click", () => { st.reviewTab = k; renderReviewView(stage, proj, st); });
    subtabs.appendChild(b);
  }
  inner.appendChild(subtabs);

  if (st.reviewTab === "docx") {
    const box = el("div", { class: "surface-card col", style: "padding:0;overflow:hidden;min-height:460px;" });
    renderDocxTab(box, proj, st);
    inner.appendChild(box);
  } else if (st.reviewTab === "media") {
    const box = el("div", { class: "surface-card col", style: "padding:0;overflow:hidden;min-height:460px;" });
    renderMediaTab(box, proj, st);
    inner.appendChild(box);
  } else if (st.reviewTab === "handoffs") {
    if (!allHandoffs.length) {
      inner.appendChild(el("div", { class: "surface-card empty-state" }, L("暂无子分支交回的成果。可在右侧「智能体」面板的子分支中点击「向父对话交回结果」。", 'No branch handoffs yet. Submit one from any child branch in the Agent drawer.')));
    } else {
      for (const { parent, handoff: ho } of allHandoffs) {
        const card = el("div", { class: "clip-card" });
        const top = el("div", { class: "row", style: "justify-content:space-between;" });
        top.append(
          el("strong", {}, `${ho.fromBranchTitle} → ${parent.title}`),
          el("div", { class: "row" }),
        );
        const right = top.lastElementChild as HTMLElement;
        const staleBadge = el("span", { class: "pill" }, L("校验中…", "Checking…"));
        right.append(
          el("span", { class: `pill ${ho.decision === "accepted" ? "pill-ok" : ho.decision === "revision_requested" ? "pill-err" : "pill-warn"}` }, handoffStatusLabel(ho.decision)),
          staleBadge,
        );
        void plugin?.store?.checkHandoffStale?.(proj.id, ho).then((r: { stale: boolean; reasons: string[] }) => {
          staleBadge.className = `pill ${r.stale ? "pill-err" : "pill-ok"}`;
          staleBadge.textContent = r.stale ? L("已过期", "Stale") : L("SHA-256 有效", "SHA-256 Valid");
          if (r.reasons?.length) staleBadge.title = r.reasons.join("\n");
        });
        card.append(top, el("div", {}, ho.summary));
        if (ho.files.length) {
          card.appendChild(el("div", { class: "mono", style: "font-size:11px;color:var(--color-meta);" }, ho.files.map((f) => `${f.path} (${f.bytes}B · ${f.sha256.slice(0, 8)})`).join(" | ")));
        }
        if (ho.reviewComment) {
          card.appendChild(el("div", { style: "font-size:12px;color:var(--color-muted);" }, `${L("审阅意见", "Review note")}: ${ho.reviewComment}`));
        }
        const acts = el("div", { class: "row" });
        const bAcc = el("button", { type: "button", class: "small-button verified-btn" }, L("接纳结果", "Accept"));
        bAcc.addEventListener("click", async () => {
          const note = await modalPrompt(L("接纳结果", "Accept Handoff"), L("审阅意见（可选）", "Review Note (optional)"), L("核验通过", "Verified"));
          await plugin?.store?.reviewBranchHandoff?.(proj.id, parent.id, ho.id, "accepted", note || "");
          await st.reload();
        });
        const bRev = el("button", { type: "button", class: "small-button danger-btn" }, L("要求修改", "Request Changes"));
        bRev.addEventListener("click", async () => {
          const note = await modalPrompt(L("要求修改", "Request Changes"), L("请填写修改要求", "Describe requested changes"), "");
          if (!note) return;
          await plugin?.store?.reviewBranchHandoff?.(proj.id, parent.id, ho.id, "revision_requested", note);
          await st.reload();
        });
        acts.append(bAcc, bRev);
        card.appendChild(acts);
        inner.appendChild(card);
      }
    }
  } else {
    if (!st.evidence.length) {
      inner.appendChild(el("div", { class: "surface-card empty-state" }, L("暂无 PDF 高亮或剪藏。在 Zotero 阅读器高亮文本或点击 ρ 按钮即可收录。", "No PDF highlights or clips yet. Highlight in Zotero Reader or click the ρ button.")));
    } else {
      for (const e of st.evidence) {
        const card = el("div", { class: "clip-card", style: `border-left-color:${e.color || "#5046c8"}` });
        if (e.text) card.appendChild(el("div", { style: "white-space:pre-wrap;" }, e.text));
        const foot = el("div", { class: "row", style: "justify-content:space-between;font-size:11.5px;color:var(--color-meta);" });
        foot.appendChild(el("span", {}, `[@${e.citationKey}]${e.pageLabel ? ` · ${L(`第 ${e.pageLabel} 页`, `p.${e.pageLabel}`)}` : ""}`));
        const bOpen = el("button", { type: "button", class: "small-button" }, L("跳至 PDF", "Open PDF"));
        bOpen.addEventListener("click", () => void openEvidenceInZotero(e));
        foot.appendChild(bOpen);
        card.appendChild(foot);
        inner.appendChild(card);
      }
    }
    if (proj.mediaAnnotations.length) {
      inner.appendChild(el("strong", { style: "margin-top:8px;" }, L(`图片区域批注汇总（${proj.mediaAnnotations.length}）`, `Figure Annotations (${proj.mediaAnnotations.length})`)));
      for (const a of proj.mediaAnnotations) {
        inner.appendChild(el("div", { class: "surface-card row", style: "justify-content:space-between;padding:8px 12px;" },
          `${a.filePath} · ${a.label} (${mediaStatusLabel(a.status)})`,
        ));
      }
    }
  }

  scroll.appendChild(inner);
  stage.appendChild(scroll);
}
