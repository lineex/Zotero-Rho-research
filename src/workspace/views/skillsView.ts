import { buildMatrixCSV } from "../../core/index";
import type { ExternalSkillInfo, ExternalSkillsReport, SkillSourceApp } from "../../runtime/skillDiscovery";
import type { ResearchProject } from "../../runtime/store";
import {
  AppState,
  el,
  formatBytes,
  getPlugin,
  renderSafeMarkdown,
} from "../context";
import { L, skillStatusLabel } from "../i18n";
import { icon } from "../icons";
import { modalAlert, modalConfirm, modalPrompt } from "../modal";
import { selectAgentEngineWithSkill } from "./drawers";

let skillQuery = "";
let skillsMode: "project" | "external" = "project";
let extSourceFilter: SkillSourceApp | "all" | "for-antigravity" | "for-codex" = "all";
let extSearchQuery = "";
let activeExternalSkillPath: string | null = null;
let lastExternalReport: ExternalSkillsReport | null = null;

const APP_BADGE_ZH: Record<SkillSourceApp, string> = {
  antigravity: "Antigravity",
  codex: "Codex",
  agents: "通用 .agents",
  claude: "Claude Code",
  project: "项目本地",
};

export async function exportEvidenceBundleZip(proj: ResearchProject, st: AppState): Promise<void> {
  const plugin = getPlugin();
  try {
    const rawItems = st.papers.map((p) => p.item);
    const jsonExp = await plugin.native.formatExport(rawItems, "json", { collectionName: proj.name });
    const bibExp = await plugin.native.formatExport(rawItems, "bibtex", { collectionName: proj.name });
    const headers = ["引用键", "年份", "标题", "DOI/PMID", ...proj.matrixColumns];
    const rows = st.papers.map((p) => [`@${p.citationKey}`, p.year, p.title, p.DOI || p.PMID || "", ...proj.matrixColumns.map((c) => proj.matrixCells[p.key]?.[c] || "")]);
    const matrixCsv = buildMatrixCSV(headers, rows);
    const { zipBytes, manifest } = await plugin.store.buildEvidenceBundleZip(proj.id, {
      papersJson: jsonExp.content,
      bibtex: bibExp.content,
      matrixCsv,
    });
    const saved = await plugin.actions.saveBinaryWithFilePicker(
      zipBytes,
      `${proj.name.replace(/[^\u4e00-\u9fa5a-zA-Z0-9_-]+/g, "-")}-证据包.zip`,
      "可复现证据包 ZIP (*.zip)",
      "*.zip",
    );
    if (saved) st.toast(`已导出 ${manifest.fileCount} 个文件（附 SHA-256 MANIFEST.json）`);
  } catch (err) {
    st.showError(`导出证据包失败：${err}`);
  }
}

export function renderSkillsView(stage: HTMLElement, proj: ResearchProject, st: AppState): void {
  const plugin = getPlugin();
  stage.textContent = "";
  const scroll = el("div", { class: "page-scroll" });
  const inner = el("div", { class: "page-inner", style: "gap:16px;" });

  const appBadge = (app: SkillSourceApp): string => {
    if (app === "agents") return L("通用 .agents", "Shared .agents");
    if (app === "project") return L("项目本地", "Project");
    return APP_BADGE_ZH[app] || app;
  };
  void appBadge;

  // Header
  const head = el("div", { class: "overview-head" });
  const tBox = el("div");
  tBox.append(
    el("h1", {}, L("技能", "Skills")),
    el("p", { class: "overview-sub" }, L(
      `项目内 ${proj.skills.length} 个 SKILL.md · 自动发现本机 Antigravity / Codex / .agents / Claude 软件技能${lastExternalReport ? `（共 ${lastExternalReport.total} 个）` : ""}`,
      `${proj.skills.length} project SKILL.md · Auto-discover local Antigravity / Codex / .agents / Claude skills${lastExternalReport ? ` (${lastExternalReport.total} found)` : ""}`,
    )),
  );
  const hActs = el("div", { class: "overview-head-actions" });
  const bCheck = el("button", { type: "button" }, L("核查制品 SHA-256", "Verify SHA-256"));
  bCheck.addEventListener("click", async () => {
    const all = proj.branches.flatMap((b) => b.handoffs || []);
    let stale = 0;
    const lines: string[] = [];
    for (const h of all) {
      const r = await plugin?.store?.checkHandoffStale?.(proj.id, h);
      if (r?.stale) { stale++; lines.push(`${L("已过期", "Stale")} [${h.fromBranchTitle}]: ${r.reasons.join("; ")}`); }
    }
    void modalAlert(
      L("制品完整性核查报告", "Artifact Integrity Report"),
      L(
        `项目名称：${proj.name}\n索引文件数：${st.files.length}\n核查交接数：${all.length}\n过期交接数：${stale}\n${lines.join("\n") || "全部交接快照与引用文件 SHA-256 均有效。"}`,
        `Project: ${proj.name}\nIndexed files: ${st.files.length}\nHandoffs checked: ${all.length}\nStale handoffs: ${stale}\n${lines.join("\n") || "All handoff snapshots and file SHA-256 hashes are valid."}`,
      ),
    );
  });
  const bZip = el("button", { type: "button", class: "primary" });
  bZip.append(icon("download", 14), document.createTextNode(L("导出证据包 (.zip)", "Export Evidence (.zip)")));
  bZip.addEventListener("click", () => void exportEvidenceBundleZip(proj, st));
  hActs.append(bCheck, bZip);
  head.append(tBox, hActs);
  inner.appendChild(head);

  // Mode subtabs
  const subtabs = el("div", { class: "subtabs", style: "margin-bottom:0;" });
  const tProj = el("button", { type: "button", class: `subtab${skillsMode === "project" ? " active" : ""}` }, L(`当前项目技能 (${proj.skills.length})`, `Project Skills (${proj.skills.length})`));
  const tExt = el("button", { type: "button", class: `subtab${skillsMode === "external" ? " active" : ""}` }, L(
    `本机软件技能自动搜索（Antigravity / Codex / .agents${lastExternalReport ? ` · ${lastExternalReport.total}` : ""}）`,
    `Local Software Skills (Antigravity / Codex / .agents${lastExternalReport ? ` · ${lastExternalReport.total}` : ""})`,
  ));
  tProj.addEventListener("click", () => { skillsMode = "project"; renderSkillsView(stage, proj, st); });
  tExt.addEventListener("click", () => { skillsMode = "external"; renderSkillsView(stage, proj, st); });
  subtabs.append(tProj, tExt);
  inner.appendChild(subtabs);

  if (skillsMode === "external") {
    renderExternalSkillsDiscoveryPane(inner, proj, st, () => renderSkillsView(stage, proj, st));
    scroll.appendChild(inner);
    stage.appendChild(scroll);
    return;
  }

  // Search bar row
  const bar = el("div", { class: "row", style: "justify-content:space-between;" });
  const sWrap = el("div", { class: "search-field" });
  const sInp = el("input", { type: "search", placeholder: L("按名称或主题搜索技能…", "Search project skills…") }) as HTMLInputElement;
  sInp.value = skillQuery;
  sWrap.append(icon("search", 15), sInp);
  const bAdd = el("button", { type: "button", class: "primary" }, L("+ 新建技能", "+ New Skill"));
  bAdd.addEventListener("click", async () => {
    const name = await modalPrompt(L("新建技能", "New Skill"), L("技能名称", "Skill Name"), "", L("例如：系统综述数据提取", "e.g., Systematic Review Extraction"));
    if (!name) return;
    const sk = await plugin?.store?.saveSkill?.(proj.id, {
      name,
      description: "",
      content: `# ${name}\n\n- Step 1:\n- Step 2:\n`,
      author: L("研究员", "Researcher"),
      reason: L("首次创建技能", "Initial skill creation"),
      evidence: "",
    });
    if (sk) st.activeSkillId = sk.id;
    st.toast(L(`已创建技能「${name}」`, `Created skill "${name}"`));
    await st.reload();
  });
  bar.append(sWrap, bAdd);
  inner.appendChild(bar);

  // Built-in templates
  const templates: Array<{ name: string; description: string; content: string }> = plugin?.store?.SAMPLE_SKILL_TEMPLATES || [];
  if (templates.length) {
    const tStrip = el("div", { class: "template-strip" });
    tStrip.appendChild(el("span", { style: "font-size:12px;font-weight:600;color:var(--color-muted);" }, L("内置科研技能模板（一键导入）：", "Built-in Templates:")));
    for (const tpl of templates) {
      const exists = proj.skills.some((s) => s.name === tpl.name);
      const tb = el("button", { type: "button", class: `small-button${exists ? "" : " verified-btn"}`, title: tpl.description }, exists ? `✓ ${tpl.name}` : `+ ${tpl.name}`);
      tb.disabled = exists;
      tb.addEventListener("click", async () => {
        const sk = await plugin?.store?.saveSkill?.(proj.id, {
          name: tpl.name,
          description: tpl.description,
          content: tpl.content,
          author: L("内置模板", "Template"),
          reason: L("导入内置科研技能模板", "Imported built-in template"),
          evidence: L("开箱即用预设", "Built-in preset"),
          enabled: true,
        });
        if (sk) st.activeSkillId = sk.id;
        st.toast(L(`已导入技能模板「${tpl.name}」`, `Imported template "${tpl.name}"`));
        await st.reload();
      });
      tStrip.appendChild(tb);
    }
    inner.appendChild(tStrip);
  }

  // Framed master-detail workbench
  if (!st.activeSkillId || !proj.skills.some((s) => s.id === st.activeSkillId)) {
    st.activeSkillId = proj.skills[0]?.id || null;
  }
  const layout = el("div", { class: "skills-layout" });
  const idxPane = el("div", { class: "skills-index" });
  const idxHead = el("div", { class: "skills-index-head" });
  idxHead.append(el("span", {}, L("项目技能列表", "Project Skills")), el("span", {}, String(proj.skills.length)));
  const list = el("div", { class: "skills-list" });
  idxPane.append(idxHead, list);

  const detail = el("div", { class: "skills-detail" });

  const drawMasterDetail = () => {
    list.textContent = "";
    const q = skillQuery.trim().toLowerCase();
    const filtered = proj.skills.filter((s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q));
    for (const s of filtered) {
      const row = el("button", { type: "button", class: `skill-row${s.id === st.activeSkillId ? " active" : ""}` });
      const top = el("div", { class: "skill-row-top" });
      top.append(
        el("strong", {}, `${s.enabled ? "● " : "○ "}${s.name}`),
        el("span", { class: `pill ${s.reviewStatus === "approved" ? "pill-ok" : "pill-warn"}` }, skillStatusLabel(s.reviewStatus)),
      );
      row.append(top, el("small", {}, s.description || L("点击编辑 SKILL.md 与审阅记录", "Click to edit SKILL.md & audit log")));
      row.addEventListener("click", () => { st.activeSkillId = s.id; drawMasterDetail(); });
      list.appendChild(row);
    }

    detail.textContent = "";
    const sk = proj.skills.find((s) => s.id === st.activeSkillId) || filtered[0];
    if (!sk) {
      detail.appendChild(el("div", { class: "empty-state" }, L("请选择或新建一个技能。", "Select or create a skill.")));
      return;
    }

    const headRow = el("div", { class: "row", style: "justify-content:space-between;" });
    const nameIn = el("input", { type: "text", style: "flex:1;font-size:16px;font-weight:700;" }) as HTMLInputElement;
    nameIn.value = sk.name;
    const enLbl = el("label", { class: "row", style: "font-size:12px;cursor:pointer;" });
    const enCb = el("input", { type: "checkbox" }) as HTMLInputElement;
    enCb.checked = sk.enabled;
    enCb.addEventListener("change", async () => {
      await plugin?.store?.reviewSkill?.(proj.id, sk.id, sk.reviewStatus, enCb.checked);
      await st.reload({ soft: true });
    });
    enLbl.append(enCb, document.createTextNode(L("注入智能体上下文", "Inject to Agent")));

    const bApprove = el("button", { type: "button", class: "small-button verified-btn" }, L("审阅通过", "Approve"));
    bApprove.addEventListener("click", async () => { await plugin?.store?.reviewSkill?.(proj.id, sk.id, "approved", true); st.toast(L("已标记为通过。", "Marked approved.")); await st.reload(); });
    const bUndo = el("button", { type: "button", class: "small-button" }, L("撤销上次变更", "Undo"));
    bUndo.disabled = sk.history.length < 2;
    bUndo.addEventListener("click", async () => { await plugin?.store?.undoSkill?.(proj.id, sk.id); st.toast(L("已撤销上次修改。", "Reverted last edit.")); await st.reload(); });
    const bDel = el("button", { type: "button", class: "small-button danger-btn" }, L("删除", "Delete"));
    bDel.addEventListener("click", async () => {
      const ok = await modalConfirm({ title: L("删除技能", "Delete Skill"), message: L(`确定删除技能「${sk.name}」吗？`, `Delete skill "${sk.name}"?`), confirmLabel: L("删除", "Delete"), danger: true });
      if (!ok) return;
      await plugin?.store?.deleteSkill?.(proj.id, sk.id);
      st.activeSkillId = null;
      await st.reload();
    });
    headRow.append(nameIn, enLbl, bApprove, bUndo, bDel);

    const descIn = el("input", { type: "text", placeholder: L("简短说明（用于技能列表与智能体索引）", "Short description for skill list & agent index") }) as HTMLInputElement;
    descIn.value = sk.description;
    const ta = el("textarea", { class: "code-editor", style: "min-height:240px;border:1px solid var(--color-hairline);border-radius:8px;" }) as HTMLTextAreaElement;
    ta.value = sk.content;

    const meta = el("div", { class: "grid-2" });
    const reasonIn = el("input", { type: "text", placeholder: L("本次变更理由", "Revision reason") }) as HTMLInputElement;
    const evIn = el("input", { type: "text", placeholder: L("依据 / 参考文献或实验证据", "Evidence / reference") }) as HTMLInputElement;
    meta.append(reasonIn, evIn);

    const saveBtn = el("button", { type: "button", class: "primary", style: "align-self:flex-end;" }, L("保存 SKILL.md 并记录审计", "Save SKILL.md & Audit"));
    saveBtn.addEventListener("click", async () => {
      await plugin?.store?.saveSkill?.(proj.id, {
        id: sk.id,
        name: nameIn.value,
        description: descIn.value,
        content: ta.value,
        author: L("研究员", "Researcher"),
        reason: reasonIn.value.trim() || L("编辑更新技能内容", "Updated skill content"),
        evidence: evIn.value.trim(),
        enabled: enCb.checked,
      });
      st.toast(L("已保存 SKILL.md 并写入审计记录。", "Saved SKILL.md & audit entry."));
      await st.reload();
    });

    detail.append(headRow, descIn, el("span", { class: "field-label" }, L("技能说明（SKILL.md）", "Skill Instructions (SKILL.md)")), ta, meta, saveBtn);
    if (sk.history.length) {
      const det = el("details");
      det.appendChild(el("summary", { style: "font-size:12px;color:var(--color-meta);cursor:pointer;" }, L(`变更审计记录（${sk.history.length}）`, `Revision Audit Log (${sk.history.length})`)));
      for (const h of sk.history) {
        const hDet = el("details", { style: "margin-top:4px;border-bottom:1px solid var(--color-divider);padding-bottom:4px;" });
        hDet.append(
          el("summary", { style: "font-size:11.5px;cursor:pointer;" }, `${h.createdAt.slice(0, 16).replace("T", " ")} · ${h.author} · ${h.reason}${h.evidence ? `（${h.evidence}）` : ""}`),
          el("pre", { class: "console-out", style: "max-height:130px;margin-top:4px;font-size:11px;" }, h.content),
        );
        det.appendChild(hDet);
      }
      detail.appendChild(det);
    }
  };

  sInp.addEventListener("input", () => { skillQuery = sInp.value; drawMasterDetail(); });
  drawMasterDetail();
  layout.append(idxPane, detail);
  inner.appendChild(layout);
  scroll.appendChild(inner);
  stage.appendChild(scroll);
}

function renderExternalSkillsDiscoveryPane(
  container: HTMLElement,
  proj: ResearchProject,
  st: AppState,
  refreshView: () => void,
): void {
  const plugin = getPlugin();

  const bar = el("div", { class: "row", style: "justify-content:space-between;gap:8px;" });
  const sWrap = el("div", { class: "search-field", style: "flex:1;max-width:440px;" });
  const qInp = el("input", {
    type: "search",
    placeholder: L("搜索 Antigravity / Codex / .agents / Claude 技能名称、描述或插件名…", "Search Antigravity / Codex / .agents / Claude skills…"),
  }) as HTMLInputElement;
  qInp.value = extSearchQuery;
  sWrap.append(icon("search", 15), qInp);

  const bRescan = el("button", { type: "button", class: "verified-btn" }, L("重新扫描本机软件技能", "Rescan Local Skills"));
  bar.append(sWrap, bRescan);
  container.appendChild(bar);

  const filterBar = el("div", { class: "row", style: "gap:5px;" });
  const rootsInfo = el("div", { style: "font-size:11.5px;color:var(--color-meta);" }, L(
    "正在自动扫描 ~/.gemini/config/skills、~/.gemini/config/plugins、~/.codex/skills、~/.codex/plugins、~/.agents/skills、~/.claude/skills…",
    "Scanning ~/.gemini/config/skills, ~/.gemini/config/plugins, ~/.codex/skills, ~/.agents/skills, ~/.claude/skills…",
  ));
  container.append(filterBar, rootsInfo);

  const layout = el("div", { class: "skills-layout" });
  const idxPane = el("div", { class: "skills-index" });
  const idxHead = el("div", { class: "skills-index-head" });
  const idxCount = el("span", {}, "0");
  idxHead.append(el("span", {}, L("已发现软件技能", "Discovered Skills")), idxCount);
  const list = el("div", { class: "skills-list" });
  idxPane.append(idxHead, list);

  const detail = el("div", { class: "skills-detail" });
  layout.append(idxPane, detail);
  container.appendChild(layout);

  const renderDetail = async (sk: ExternalSkillInfo | null) => {
    detail.textContent = "";
    if (!sk) {
      detail.appendChild(el("div", { class: "empty-state" }, "点击左侧任意软件技能查看完整 SKILL.md，可一键导入当前项目或用 Antigravity / Codex 智能体直接调用。"));
      return;
    }
    const alreadyInProject = proj.skills.some((p) => p.name.toLowerCase() === sk.name.toLowerCase());
    const top = el("div", { class: "row", style: "justify-content:space-between;gap:8px;" });
    const titleWrap = el("div", { class: "col", style: "gap:4px;flex:1;" });
    titleWrap.appendChild(el("h2", { style: "font-size:17px;font-weight:700;" }, sk.name));
    const badges = el("div", { class: "row", style: "gap:5px;" });
    badges.append(
      el("span", { class: "pill pill-accent" }, APP_BADGE_ZH[sk.sourceApp] || sk.sourceApp),
      el("span", { class: "pill" }, sk.sourceLabel),
      el("span", { class: "pill" }, formatBytes(sk.bytes)),
    );
    if (alreadyInProject) badges.appendChild(el("span", { class: "pill pill-ok" }, "已导入当前项目"));
    titleWrap.appendChild(badges);

    const acts = el("div", { class: "row", style: "gap:6px;" });
    const targetEngine: "antigravity" | "codex" = sk.sourceApp === "codex" ? "codex" : "antigravity";
    const bUseAgent = el("button", { type: "button", class: "small-button verified-btn" },
      `⚡ 用 ${targetEngine === "codex" ? "Codex" : "Antigravity"} 智能体使用`,
    );
    bUseAgent.addEventListener("click", () => {
      selectAgentEngineWithSkill(targetEngine, sk);
      st.drawer = "agent";
      st.toast(`已切换至 ${targetEngine === "codex" ? "Codex" : "Antigravity"} 并挂载技能「${sk.name}」！`);
      st.render();
    });
    const bImport = el("button", { type: "button", class: "small-button primary" }, alreadyInProject ? "更新导入到项目" : "+ 导入并同步至 .agents/skills");
    bImport.addEventListener("click", async () => {
      try {
        const saved = await plugin.skills.importExternalToProject(proj.id, sk);
        st.activeSkillId = saved.id;
        st.toast(`已导入技能「${sk.name}」并同步至项目 .agents/skills/！`);
        await st.reload({ soft: true });
        void renderDetail(sk);
      } catch (err) {
        st.showError(`导入技能失败：${err}`);
      }
    });
    acts.append(bUseAgent, bImport);
    top.append(titleWrap, acts);

    const pathBox = el("div", { class: "mono", style: "font-size:11px;color:var(--color-meta);padding:6px 9px;border-radius:6px;background:var(--color-well);word-break:break-all;" }, sk.filePath);
    const preview = el("div", { class: "ms-preview", style: "border:1px solid var(--color-divider);border-radius:8px;max-height:420px;padding:12px 16px;" }, "正在读取 SKILL.md 内容…");
    detail.append(top, pathBox, preview);

    try {
      const content = await plugin.skills.readExternal(sk.filePath);
      const bodyOnly = String(content || "").replace(/^\uFEFF?---\s*\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n|$)/, "").trim();
      renderSafeMarkdown(preview, bodyOnly || content);
    } catch (err) {
      preview.textContent = `无法读取技能文件：${err}`;
    }
  };

  const loadSkills = async (force: boolean) => {
    if (!plugin?.skills?.searchExternal) {
      rootsInfo.textContent = "未检测到本机技能扫描接口。";
      return;
    }
    try {
      const res = await plugin.skills.searchExternal({
        query: extSearchQuery,
        sourceApp: extSourceFilter,
        limit: 160,
        force,
        projectId: proj.id,
      });
      const rep: ExternalSkillsReport = res.report;
      lastExternalReport = rep;

      // Update software filter chips with live counts
      filterBar.textContent = "";
      const filters: Array<[typeof extSourceFilter, string]> = [
        ["all", `全部软件 (${rep.total})`],
        ["for-antigravity", `Antigravity 可用 (${rep.counts.antigravity + rep.counts.agents})`],
        ["for-codex", `Codex 可用 (${rep.counts.codex + rep.counts.agents})`],
        ["antigravity", `仅 Antigravity (${rep.counts.antigravity})`],
        ["codex", `仅 Codex (${rep.counts.codex})`],
        ["agents", `通用 .agents (${rep.counts.agents})`],
        ["claude", `Claude Code (${rep.counts.claude})`],
      ];
      for (const [id, lbl] of filters) {
        const b = el("button", { type: "button", class: `files-filter${extSourceFilter === id ? " on" : ""}` }, lbl);
        b.addEventListener("click", () => { extSourceFilter = id; void loadSkills(false); });
        filterBar.appendChild(b);
      }

      rootsInfo.textContent = rep.roots.length
        ? `已自动扫描 ${rep.roots.length} 个软件技能目录：` + rep.roots.map((r) => `${r.label} (${r.count})`).join(" · ")
        : "未在本机默认目录发现外部软件技能。";

      const matches: ExternalSkillInfo[] = res.matches || [];
      idxCount.textContent = `${matches.length} / ${rep.total}`;
      list.textContent = "";

      if (!matches.length) {
        list.appendChild(el("div", { class: "empty-state", style: "padding:24px 12px;" }, "没有匹配的软件技能，请尝试其他关键词或切换软件过滤条件。"));
        void renderDetail(null);
        return;
      }

      if (!activeExternalSkillPath || !matches.some((m) => m.filePath === activeExternalSkillPath)) {
        activeExternalSkillPath = matches[0].filePath;
      }

      for (const sk of matches) {
        const row = el("button", { type: "button", class: `skill-row${sk.filePath === activeExternalSkillPath ? " active" : ""}` });
        const top = el("div", { class: "skill-row-top" });
        top.append(
          el("strong", {}, sk.name),
          el("span", { class: `pill ${sk.sourceApp === "antigravity" ? "pill-accent" : sk.sourceApp === "codex" ? "pill-ok" : ""}` }, APP_BADGE_ZH[sk.sourceApp] || sk.sourceApp),
        );
        row.append(top, el("small", {}, sk.description || sk.sourceLabel));
        row.addEventListener("click", () => {
          activeExternalSkillPath = sk.filePath;
          list.querySelectorAll(".skill-row").forEach((n) => n.classList.remove("active"));
          row.classList.add("active");
          void renderDetail(sk);
        });
        list.appendChild(row);
      }

      const activeSk = matches.find((m) => m.filePath === activeExternalSkillPath) || matches[0];
      void renderDetail(activeSk);
    } catch (err) {
      rootsInfo.textContent = `扫描本机软件技能失败：${err}`;
    }
  };

  bRescan.addEventListener("click", async () => {
    bRescan.textContent = "扫描中…";
    await loadSkills(true);
    bRescan.textContent = "重新扫描本机软件技能";
    refreshView();
  });
  qInp.addEventListener("input", () => { extSearchQuery = qInp.value; void loadSkills(false); });
  void loadSkills(false);
}
