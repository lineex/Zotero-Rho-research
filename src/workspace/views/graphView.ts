import { buildWorkGraph, WorkGraphNode } from "../../core/index";
import type { ResearchProject } from "../../runtime/store";
import {
  AppState,
  BRANCH_STATUS_ZH,
  el,
  FILE_KIND_ZH,
  formatBytes,
  getPlugin,
  MS_STATUS_ZH,
  relativeTimeZh,
  renderSafeMarkdown,
  svgEl,
  TIMELINE_KIND_ZH,
} from "../context";
import { icon } from "../icons";

let graphZoom = 1;
let graphFilterKind = "all";
let selectedGraphNodeId: string | null = null;

export function renderGraphView(stage: HTMLElement, proj: ResearchProject, st: AppState): void {
  stage.textContent = "";
  const wrap = el("div", { class: "studio-wrap" });

  // Top switcher bar matching 07_rich_graph.png
  const bar = el("div", { class: "studio-bar" });
  const left = el("div", { class: "row", style: "gap:10px;" });
  const seg = el("div", { class: "seg-group" });
  const bFind = el("button", { type: "button", class: `seg-btn${st.graphMode === "findings" ? " active" : ""}` }, "发现");
  const bMap = el("button", { type: "button", class: `seg-btn${st.graphMode === "map" ? " active" : ""}` }, "活动图谱");
  bFind.addEventListener("click", () => { st.graphMode = "findings"; renderGraphView(stage, proj, st); });
  bMap.addEventListener("click", () => { st.graphMode = "map"; renderGraphView(stage, proj, st); });
  seg.append(bFind, bMap);
  left.append(seg, el("span", {}, `共 ${st.papers.length} 篇文献 · ${proj.branches.length} 条分支 · ${st.files.length} 个文件 · ${proj.timeline.length} 条记录`));
  bar.appendChild(left);
  bar.appendChild(el("span", {}, "来自项目笔记与工作记录"));
  wrap.appendChild(bar);

  if (st.graphMode === "findings") {
    const scroll = el("div", { class: "page-scroll" });
    const inner = el("div", { class: "page-inner" });
    const cols = el("div", { class: "overview-columns" });
    const mainCol = el("div", { class: "overview-main" });
    const plugin = getPlugin();

    // Stale handoff warning slot
    const staleSlot = el("div");
    mainCol.appendChild(staleSlot);
    const allHos = proj.branches.flatMap((b) => b.handoffs || []);
    if (allHos.length && plugin?.store?.checkHandoffStale) {
      void Promise.all(allHos.map(async (h) => ({ h, r: await plugin.store.checkHandoffStale(proj.id, h) }))).then((checks) => {
        const bad = checks.filter((x) => x.r?.stale);
        if (!bad.length) return;
        const warn = el("div", { class: "surface-card row", style: "background:var(--color-amber-soft);border-color:var(--color-amber-line);color:var(--color-amber-text);justify-content:space-between;padding:10px 14px;" });
        warn.append(
          el("span", { style: "font-size:12.5px;" }, `⚠ 检测到 ${bad.length} 项子分支交接产物已过期（文件或子分支有更新），建议前往审阅核查。`),
          el("button", { type: "button", class: "small-button" }, "去审阅"),
        );
        warn.querySelector("button")!.addEventListener("click", () => { st.reviewTab = "handoffs"; st.setRoute("review"); });
        staleSlot.appendChild(warn);
      });
    }

    mainCol.appendChild(el("span", { class: "board-eyebrow" }, "核心研究问题"));
    mainCol.appendChild(
      el("h1", { style: "font-size:21px;font-weight:700;line-height:1.4;" }, proj.researchQuestion || "尚未在「概览」中填写核心研究问题。"),
    );

    const fSec = el("div", { class: "section-block" });
    const fTitle = el("h2", {}, "已记录发现");
    fTitle.appendChild(el("span", { class: "section-count" }, String(proj.answers.length)));
    fSec.appendChild(fTitle);
    if (!proj.answers.length) {
      fSec.appendChild(el("div", { class: "finding-card", style: "color:var(--color-meta);" }, "暂无已记录发现。可在「概览」点击「+ 记录结论」沉淀经过核查的结论。"));
    } else {
      proj.answers.forEach((a, i) => {
        const fc = el("div", { class: `finding-card${i === 0 ? " lead" : ""}` });
        const body = el("div", { class: "ms-preview", style: "border:0;background:transparent;padding:0;font-size:13px;" });
        renderSafeMarkdown(body, a.answer);
        fc.append(el("strong", { style: "display:block;margin-bottom:4px;" }, a.question), body);
        fSec.appendChild(fc);
      });
    }
    mainCol.appendChild(fSec);

    const cSec = el("div", { class: "section-block" });
    const cTitle = el("h2", {}, "活动时间线");
    cTitle.appendChild(el("span", { class: "section-count" }, String(proj.timeline.length)));
    cSec.appendChild(cTitle);
    const tlBox = el("div", { class: "surface-card col", style: "gap:0;padding:6px 14px;" });
    for (const ev of proj.timeline.slice(0, 25)) {
      const r = el("div", { class: "row", style: "justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--color-divider);font-size:12.5px;" });
      const l = el("div", { class: "row" });
      l.append(el("span", { class: "pill pill-accent" }, TIMELINE_KIND_ZH[ev.kind] || ev.kind), el("span", {}, ev.title));
      r.append(l, el("span", { style: "font-size:11px;color:var(--color-meta);" }, relativeTimeZh(ev.createdAt)));
      tlBox.appendChild(r);
    }
    cSec.appendChild(tlBox);
    mainCol.appendChild(cSec);

    // Right column: File History
    const sideCol = el("div", { class: "overview-side" });
    sideCol.appendChild(el("h2", { style: "font-size:14.5px;font-weight:650;" }, "项目文件与版本"));
    if (!st.files.length) {
      sideCol.appendChild(el("div", { class: "surface-card", style: "color:var(--color-meta);font-size:12.5px;" }, "暂无项目文件。"));
    } else {
      const fl = el("div", { class: "surface-card col", style: "gap:0;padding:6px 12px;" });
      for (const f of st.files.slice(0, 12)) {
        const btn = el("button", { type: "button", class: "files-row" });
        btn.append(icon(f.kind === "table" ? "table" : f.kind === "image" ? "image" : "file", 14), el("span", { class: "files-name" }, f.path), el("span", { class: "files-meta" }, formatBytes(f.bytes)));
        btn.addEventListener("click", () => { st.openFileInStudio(f.path); st.setRoute("studio"); });
        fl.appendChild(btn);
      }
      sideCol.appendChild(fl);
    }

    cols.append(mainCol, sideCol);
    inner.appendChild(cols);
    scroll.appendChild(inner);
    wrap.appendChild(scroll);
    stage.appendChild(wrap);
    return;
  }

  // Activity Map (Interactive Dotted Canvas DAG + Zoom + Filter + Node Inspector)
  const filterRow = el("div", { class: "pane-toolbar", style: "justify-content:space-between;" });
  const kPills = el("div", { class: "row", style: "gap:4px;" });
  for (const [k, l] of [["all", "全部节点"], ["goal", "目标"], ["paper", "文献"], ["evidence", "证据"], ["file", "文件"], ["branch", "分支"], ["manuscript", "终稿"]] as const) {
    const b = el("button", { type: "button", class: `files-filter${graphFilterKind === k ? " on" : ""}` }, l);
    b.addEventListener("click", () => { graphFilterKind = k; renderGraphView(stage, proj, st); });
    kPills.appendChild(b);
  }
  const zCtrls = el("div", { class: "row", style: "gap:4px;" });
  const bZOut = el("button", { type: "button", class: "small-button" }, "−");
  const zLbl = el("span", { style: "font-size:12px;min-width:44px;text-align:center;" }, `${Math.round(graphZoom * 100)}%`);
  const bZIn = el("button", { type: "button", class: "small-button" }, "+");
  const bZFit = el("button", { type: "button", class: "small-button" }, "适应");
  bZOut.addEventListener("click", () => { graphZoom = Math.max(0.5, +(graphZoom - 0.15).toFixed(2)); renderGraphView(stage, proj, st); });
  bZIn.addEventListener("click", () => { graphZoom = Math.min(2, +(graphZoom + 0.15).toFixed(2)); renderGraphView(stage, proj, st); });
  bZFit.addEventListener("click", () => { graphZoom = 1; renderGraphView(stage, proj, st); });
  zCtrls.append(bZOut, zLbl, bZIn, bZFit);
  filterRow.append(kPills, zCtrls);
  wrap.appendChild(filterRow);

  const rowShell = el("div", { class: "graph-wrap-row" });
  const canvas = el("div", { class: "graph-canvas" });
  const inspector = el("aside", { class: "graph-inspector" });
  const layout = buildWorkGraph({
    projectName: proj.name,
    researchQuestion: proj.researchQuestion,
    papers: st.papers.map((p) => ({ key: p.key, citationKey: p.citationKey, title: p.title })),
    evidenceCount: st.evidence.length,
    files: st.files.map((f) => ({ path: f.path, kind: f.kind })),
    branches: proj.branches.map((b) => ({ id: b.id, parentId: b.parentId, title: b.title, status: b.status })),
    manuscriptTitle: proj.manuscript.title,
    manuscriptStatus: proj.manuscript.status,
  });

  const visibleNodes = layout.nodes.filter((n) => graphFilterKind === "all" || n.kind === graphFilterKind);
  const visibleIds = new Set(visibleNodes.map((n) => n.id));
  const svg = svgEl("svg", {
    viewBox: `0 0 ${layout.width} ${layout.height}`,
    ...(graphZoom === 1
      ? { width: "100%", style: "max-width:100%;height:auto;min-height:360px;display:block;" }
      : {
          width: String(Math.round(layout.width * graphZoom)),
          height: String(Math.round(layout.height * graphZoom)),
          style: "min-height:360px;display:block;",
        }),
  });
  const nodeMap = new Map(layout.nodes.map((n) => [n.id, n]));
  const boxW = 176, boxH = 54;

  for (const edge of layout.edges) {
    if (!visibleIds.has(edge.from) || !visibleIds.has(edge.to)) continue;
    const from = nodeMap.get(edge.from);
    const to = nodeMap.get(edge.to);
    if (!from || !to) continue;
    const x1 = from.x + boxW, y1 = from.y + boxH / 2, x2 = to.x, y2 = to.y + boxH / 2;
    const mx = (x1 + x2) / 2;
    svg.appendChild(svgEl("path", {
      d: `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`,
      fill: "none", stroke: "#9fa3b2", "stroke-width": 1.6,
    }));
  }

  const kindMeta: Record<string, [string, string]> = {
    goal: ["目标", "#5046c8"],
    paper: ["文献", "#168361"],
    evidence: ["证据", "#a96210"],
    file: ["文件", "#2558b8"],
    branch: ["分支", "#7c3aed"],
    manuscript: ["终稿", "#059669"],
  };

  const zhSub = (raw?: string, kind?: string): string => {
    if (!raw) return "";
    if (kind === "evidence") return "PDF 高亮与剪藏";
    return BRANCH_STATUS_ZH[raw] || MS_STATUS_ZH[raw] || FILE_KIND_ZH[raw] || raw;
  };
  const zhLbl = (raw: string, kind: string): string =>
    kind === "evidence" ? raw.replace(/^Evidence\s*/i, "证据 ") : raw;

  const openNodeTarget = (node: WorkGraphNode) => {
    if (node.kind === "branch" && node.targetId) {
      st.activeBranchId = node.targetId;
      st.drawer = "agent";
      st.render();
    } else if (node.kind === "file" && node.targetId) {
      st.openFileInStudio(node.targetId);
      st.setRoute("studio");
    } else if (node.kind === "manuscript") {
      st.openTab({ id: "manuscript", kind: "manuscript", title: "终稿写作" });
      st.setRoute("studio");
    } else if (node.kind === "paper" || node.kind === "evidence") {
      st.researchTab = node.kind === "paper" ? "papers" : "evidence";
      st.setRoute("research");
    } else {
      st.setRoute("overview");
    }
  };

  const drawInspector = (node: WorkGraphNode | null) => {
    inspector.textContent = "";
    inspector.appendChild(el("strong", { style: "font-size:13px;" }, "节点详情"));
    if (!node) {
      inspector.appendChild(el("div", { style: "font-size:12px;color:var(--color-meta);" }, "点击画布中的任意节点查看详情与快速跳转。"));
      return;
    }
    const [kZh] = kindMeta[node.kind] || ["节点", "#5046c8"];
    const inDeg = layout.edges.filter((e) => e.to === node.id).length;
    const outDeg = layout.edges.filter((e) => e.from === node.id).length;
    inspector.append(
      el("span", { class: "pill pill-accent", style: "align-self:flex-start;" }, kZh),
      el("strong", { style: "font-size:14.5px;line-height:1.4;" }, zhLbl(node.label, node.kind)),
      el("div", { style: "font-size:12px;color:var(--color-muted);" }, node.subtitle ? zhSub(node.subtitle, node.kind) : "无附加状态"),
      el("div", { style: "font-size:11.5px;color:var(--color-meta);" }, `上游连接：${inDeg} · 下游连接：${outDeg}`),
    );
    const bGo = el("button", { type: "button", class: "small-button primary" }, "打开对应内容");
    bGo.addEventListener("click", () => openNodeTarget(node));
    inspector.appendChild(bGo);
  };

  for (const node of visibleNodes) {
    const [kZh, color] = kindMeta[node.kind] || ["节点", "#5046c8"];
    const isSel = node.id === selectedGraphNodeId;
    const g = svgEl("g", { class: "graph-node" });
    const stroke = node.status === "stale" ? "#bf3742" : isSel ? "#20212b" : color;
    g.appendChild(svgEl("rect", { x: node.x, y: node.y, width: boxW, height: boxH, rx: 10, fill: isSel ? "#f0effe" : "#ffffff", stroke, "stroke-width": isSel ? 2.4 : 1.5 }));
    g.appendChild(svgEl("rect", { x: node.x, y: node.y, width: 5, height: boxH, rx: 2.5, fill: stroke }));
    g.appendChild(svgEl("text", { x: node.x + 14, y: node.y + 22, "font-size": 12, "font-weight": 600, fill: "#20212b" }, zhLbl(node.label, node.kind).slice(0, 12)));
    g.appendChild(svgEl("text", { x: node.x + 14, y: node.y + 40, "font-size": 10.5, fill: "#676a79" }, `${kZh}${node.subtitle ? ` · ${zhSub(node.subtitle, node.kind).slice(0, 10)}` : ""}`));
    g.addEventListener("click", () => {
      selectedGraphNodeId = node.id;
      drawInspector(node);
    });
    g.addEventListener("dblclick", () => openNodeTarget(node));
    svg.appendChild(g);
  }
  drawInspector(visibleNodes.find((n) => n.id === selectedGraphNodeId) || visibleNodes[0] || null);
  canvas.appendChild(svg);
  rowShell.append(canvas, inspector);
  wrap.appendChild(rowShell);
  stage.appendChild(wrap);
}
