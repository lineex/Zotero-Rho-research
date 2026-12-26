import {
  BRANCH_LIMITS,
  buildResearchContextPrompt,
  diffTables,
  flattenBranchTree,
  getBranchAncestors,
  parseDelimitedTable,
  profileTable,
} from "../../core/index";
import type { ExternalSkillInfo } from "../../runtime/skillDiscovery";
import type { ResearchProject } from "../../runtime/store";
import {
  AppState,
  createStandaloneZoteroNote,
  el,
  getPlugin,
  renderSafeMarkdown,
} from "../context";
import { branchStatusLabel, handoffStatusLabel, L, relativeTimeLabel } from "../i18n";
import { icon } from "../icons";
import { modalForm, modalPrompt, openRuntimeSettingsModal } from "../modal";

type AgentMode = "antigravity" | "codex" | "cli" | "api" | "offline";
let agentMode: AgentMode | null = null;
let agyModeSel: "auto" | "accept-edits" | "plan" = "auto";
let codexSandboxSel: "workspace-write" | "read-only" = "workspace-write";
let cachedRuntimeProbe: any = null;
let runtimeProbeStarted = false;
const mountedExternalSkills = new Map<string, ExternalSkillInfo>();
let draftComposerText = "";

if (typeof window !== "undefined") {
  window.addEventListener("rho:prefill-agent-prompt", (ev: any) => {
    const p = String(ev?.detail?.prompt || "").trim();
    if (p) draftComposerText = p;
  });
}

const SOURCE_APP_BADGE: Record<string, string> = {
  antigravity: "Antigravity",
  codex: "Codex",
  agents: "通用 .agents",
  claude: "Claude",
  project: "项目本地",
};

export function selectAgentEngineWithSkill(
  engine: "antigravity" | "codex" | "cli" | "api" | "offline",
  skill?: ExternalSkillInfo,
): void {
  agentMode = engine;
  if (skill) mountedExternalSkills.set(skill.filePath, skill);
}

export function renderSideDrawer(drawerEl: HTMLElement, proj: ResearchProject, st: AppState): void {
  if (!st.drawer) {
    drawerEl.hidden = true;
    drawerEl.textContent = "";
    return;
  }
  drawerEl.hidden = false;
  if (st.drawer === "notes") renderNotesDrawer(drawerEl, proj, st);
  else renderAgentDrawer(drawerEl, proj, st);
}

function renderNotesDrawer(drawerEl: HTMLElement, proj: ResearchProject, st: AppState): void {
  const plugin = getPlugin();
  drawerEl.textContent = "";

  const head = el("div", { class: "drawer-head" });
  head.append(icon("document", 16), el("strong", { style: "margin-right:auto;" }, L("项目笔记", "Project Notes")));

  const btnCite = el("button", { type: "button", class: "small-button" }, L("引用", "Cite"));
  const btnSyncZotero = el("button", { type: "button", class: "small-button verified-btn", title: L("幂等双向同步到同一条 Zotero 独立笔记（#Rho研究同步，不重复建条）", "Idempotently sync to a single linked Zotero note") }, proj.syncedNoteKey ? L("更新 Zotero", "Update Note") : L("同步 Zotero", "Sync Zotero"));
  const modeGrp = el("div", { class: "seg-group" });
  const bRead = el("button", { type: "button", class: `seg-btn${st.notesMode === "read" ? " active" : ""}` }, L("阅读", "Read"));
  const bEdit = el("button", { type: "button", class: `seg-btn${st.notesMode === "edit" ? " active" : ""}` }, L("编辑", "Edit"));
  modeGrp.append(bRead, bEdit);

  const btnClose = el("button", { type: "button", class: "icon-button", title: L("收起笔记", "Close Notes") });
  btnClose.appendChild(icon("close", 15));
  btnClose.addEventListener("click", () => { st.drawer = null; st.render(); });

  head.append(btnCite, btnSyncZotero, modeGrp, btnClose);
  drawerEl.appendChild(head);

  const ta = el("textarea", {
    class: "code-editor",
    style: "flex:1;padding:14px 16px;font-family:var(--font-ui);font-size:13.5px;line-height:1.6;",
    placeholder: L("记录项目研究思路、决策与待办（自动保存至 project-notes.md）…", "Write project notes, decisions, and tasks (auto-saved to project-notes.md)…"),
  }) as HTMLTextAreaElement;
  ta.value = proj.projectNotes || "";
  st.registerEditor(ta, L("项目笔记", "Project Notes"), proj.id);

  const mdView = el("div", { class: "ms-preview", style: "flex:1;border:0;padding:14px 18px 40px;" });
  renderSafeMarkdown(mdView, ta.value);

  const syncMode = () => {
    bRead.classList.toggle("active", st.notesMode === "read");
    bEdit.classList.toggle("active", st.notesMode === "edit");
    mdView.hidden = st.notesMode !== "read";
    ta.hidden = st.notesMode !== "edit";
    if (st.notesMode === "read") renderSafeMarkdown(mdView, ta.value);
    else ta.focus();
  };
  bRead.addEventListener("click", () => { st.notesMode = "read"; syncMode(); });
  bEdit.addEventListener("click", () => { st.notesMode = "edit"; syncMode(); });
  btnCite.addEventListener("click", () => {
    st.notesMode = "edit";
    syncMode();
    st.openCiteModal(ta, proj);
  });
  btnSyncZotero.addEventListener("click", async () => {
    try {
      await plugin?.store?.updateProjectMeta?.(proj.id, { projectNotes: ta.value });
      if (plugin?.zotero?.syncNote) {
        const res = await plugin.zotero.syncNote(proj.id, "notes", `${proj.name} — 项目笔记`, ta.value);
        btnSyncZotero.textContent = "更新 Zotero";
        st.toast(res.updated ? `已双向更新 Zotero 笔记（Key: ${res.key}）！` : `已新建并绑定 Zotero 独立笔记（Key: ${res.key}）！`);
        await st.reload({ soft: true });
      } else {
        await createStandaloneZoteroNote(`${proj.name} — 项目笔记`, ta.value);
      }
    } catch (err) {
      st.showError(`同步 Zotero 笔记失败：${err}`);
    }
  });

  let timer: number | null = null;
  const savePill = el("span", { style: "font-size:11px;color:var(--color-meta);padding:4px 14px;border-top:1px solid var(--color-divider);" }, L("自动保存 · project-notes.md", "Auto-save · project-notes.md"));
  ta.addEventListener("input", () => {
    savePill.textContent = L("保存中…", "Saving…");
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(async () => {
      try {
        await plugin?.store?.updateProjectMeta?.(proj.id, { projectNotes: ta.value });
        savePill.textContent = L("已保存到 project-notes.md", "Saved to project-notes.md");
      } catch (err) {
        savePill.textContent = L(`保存失败：${err}`, `Save failed: ${err}`);
      }
    }, 450);
  });

  drawerEl.append(mdView, ta, savePill);
  syncMode();
}

async function runOfflineSlashCommand(raw: string, proj: ResearchProject, st: AppState): Promise<string | null> {
  const plugin = getPlugin();
  const cmd = raw.trim();
  if (!cmd.startsWith("/")) return null;
  const parts = cmd.split(/\s+/);
  const head = parts[0].toLowerCase();

  if (head === "/help") {
    return [
      "### 离线科研指令清单（零网络零依赖）",
      "- `/summary` — 汇总当前项目状态、文献、文件与分支",
      "- `/files` — 列出项目内全部文件",
      "- `/stat <csv路径>` — 对指定 CSV 计算列统计画像（默认首个 CSV）",
      "- `/diff <旧csv> <新csv>` — 输出两张 CSV 表的单元格差异明细",
      "- `/cite <关键词>` — 检索已关联文献并生成引用键列表",
      "- `/extract` — 离线从关联文献 PDF 全文 + 摘要自动抽取对比矩阵空白项",
      "- `/audit` — 核查终稿中所有 `[@citeKey]` 引用的完整性与未引用文献",
      "- `/analyze` — 对当前固定的代码结果 / 表格列与选定行 / 图表点位 / 图片框选区域生成离线结构化解读",
      "- `/skills <关键词>` — 自动搜索本机 Antigravity / Codex / .agents / Claude 已安装技能",
      "- `/code` — 生成一段可一键点击「▶ 送入笔记本运行」的统计分析代码块",
      "- `/sample` — 一键加载完整示例研究文件包",
      "- 也可键入 `/技能名` 或点击「搜索软件技能」挂载 Antigravity / Codex 技能，并直接切换 **Antigravity (agy) / Codex / AI API** 执行。",
    ].join("\n");
  }
  if (head === "/analyze") {
    const ctxItems = st.analysisContext || [];
    const selRows = st.selectedDataRows || [];
    if (!ctxItems.length && !selRows.length) {
      return "当前尚未固定任何分析对象。可在：\n- **代码编辑器 / 笔记本** 点击「✨ AI 解读结果」\n- **数据表格** 点击任意**列头**或**数据行**，再点「✨ AI 解读此列 / 所选部分」\n- **交互图表 / 图片批注** 点选数据点或**拖拽框选局部区域**，再点「✨ AI 解读此区域」\n固定后再次执行 `/analyze`，或直接切换 **Antigravity / Codex / AI API** 深度解读！";
    }
    const out: string[] = ["### 离线结构化结果解读摘要（零依赖）"];
    for (const item of ctxItems) {
      out.push(`\n#### [${item.kind.toUpperCase()}] ${item.title}${item.filePath ? `（\`${item.filePath}\`）` : ""}`);
      out.push(item.detail);
    }
    if (selRows.length) {
      out.push(`\n#### 已绑定数据行（共 ${selRows.length} 行）`);
      out.push("```json\n" + JSON.stringify(selRows.slice(0, 12), null, 2) + "\n```");
    }
    out.push("\n> 提示：以上精确切片已绑定至右侧智能体上下文。直接切换上方引擎为 **Antigravity / Codex / AI API** 并提问（例如「解释此异常点与组间统计意义」），AI 将基于完全一致的数值与本地图像路径进行深度解读。");
    return out.join("\n");
  }
  if (head === "/skills") {
    const q = parts.slice(1).join(" ");
    if (!plugin?.skills?.searchExternal) return "本机技能自动搜索模块尚未就绪。";
    const scope = agentMode === "antigravity" ? "for-antigravity" : agentMode === "codex" ? "for-codex" : "all";
    const res = await plugin.skills.searchExternal({ query: q, sourceApp: scope, limit: 15, projectId: proj.id });
    if (!res?.matches?.length) return `未在对应软件中找到包含「${q || "*"}」的技能。可前往「技能 → 本机软件技能库」切换软件范围检索。`;
    return [
      `### 自动搜索本机软件技能（命中 ${res.matches.length} / 总计 ${res.report.total} 个）`,
      `- Antigravity: ${res.report.counts.antigravity} · Codex: ${res.report.counts.codex} · 通用 .agents: ${res.report.counts.agents} · Claude: ${res.report.counts.claude}`,
      "",
      ...res.matches.map((s: ExternalSkillInfo) => `- **[${SOURCE_APP_BADGE[s.sourceApp] || s.sourceApp}] \`${s.name}\`**：${s.description || s.sourceLabel}`),
      "",
      "提示：点击输入框上方「🔍 搜索软件技能」或键入 `/技能名` 即可一键挂载进当前对话！",
    ].join("\n");
  }
  if (head === "/extract") {
    if (!st.papers.length) return "当前项目尚未关联 Zotero 文献。请先前往「Zotero 文库」勾选加入项目。";
    let filled = 0;
    const lines: string[] = [`**已完成 ${st.papers.length} 篇关联文献的离线对比矩阵自动提取：**`];
    for (const p of st.papers) {
      const ft = (await plugin?.zotero?.extractFullText?.(p.key, 20)) || { text: p.abstractNote || "" };
      const anns = st.evidence.filter((e) => e.itemKey === p.key).map((e) => `${e.text} ${e.comment}`).join("\n");
      const extracted = plugin?.zotero?.extractHeuristicMatrixFields?.({
        title: p.title,
        abstractNote: p.abstractNote,
        fullText: ft.text || "",
        annotationsText: anns,
        columns: proj.matrixColumns,
      }) || {};
      const summaryParts: string[] = [];
      for (const col of proj.matrixColumns) {
        const cur = proj.matrixCells[p.key]?.[col] || "";
        const val = String(extracted[col] || "").trim();
        if (!cur.trim() && val) {
          await plugin?.store?.setMatrixCell?.(proj.id, p.key, col, val);
          filled++;
          summaryParts.push(`${col}: ${val.slice(0, 28)}`);
        }
      }
      lines.push(`- \`[@${p.citationKey}]\` ${summaryParts.length ? summaryParts.join(" · ") : "（已有人工记录，未覆盖）"}`);
    }
    lines.push(`\n共自动填充 **${filled}** 个空白单元格，可前往「研究 → 文献与矩阵」或「工作台 → 对比矩阵」审阅。`);
    return lines.join("\n");
  }
  if (head === "/audit") {
    const ms = proj.manuscript.content || "";
    const tokens = [...ms.matchAll(/\[\@([^\]]+)\]/g)];
    const citedKeys = new Set<string>();
    for (const m of tokens) {
      for (const part of m[1].split(/[;,]/)) {
        const clean = part.trim().replace(/^@/, "");
        if (clean) citedKeys.add(clean);
      }
    }
    const linkedMap = new Map(st.papers.map((p) => [p.citationKey, p]));
    const verified = [...citedKeys].filter((k) => linkedMap.has(k));
    const missing = [...citedKeys].filter((k) => !linkedMap.has(k));
    const uncited = st.papers.filter((p) => !citedKeys.has(p.citationKey));
    return [
      `### 终稿引用完整性核查报告`,
      `- 正文引用出现次数：**${tokens.length}** 处（涉及 **${citedKeys.size}** 个独立引用键）`,
      `- ✓ 已匹配关联文献：**${verified.length}** 篇${verified.length ? `（${verified.map((k) => `\`@${k}\``).join(", ")}）` : ""}`,
      `- ⚠ 未在项目关联文献中找到：**${missing.length}** 个${missing.length ? `（${missing.map((k) => `\`@${k}\``).join(", ")}）` : "（无缺失）"}`,
      `- ○ 已关联但正文尚未引用：**${uncited.length}** 篇${uncited.length ? `（${uncited.slice(0, 8).map((p) => `\`@${p.citationKey}\``).join(", ")}）` : ""}`,
    ].join("\n");
  }
  if (head === "/code") {
    return [
      "下面是一段零依赖内置 JS 队列统计与回归分析代码，点击代码块右上角 **「▶ 送入笔记本运行」** 即可自动写入笔记本并执行：",
      "```js",
      "const tbl = parseCSV(await readFile(\"data/sample_cohort_v2.csv\"));",
      "const ctrl = tbl.rows.filter(r => r[1] === \"对照\").map(r => Number(r[5]) - Number(r[6]));",
      "const trt  = tbl.rows.filter(r => r[1] === \"干预\").map(r => Number(r[5]) - Number(r[6]));",
      "print(\"Welch 双样本 t 检验：\", ttest(trt, ctrl));",
      "print(\"Mann-Whitney U 检验：\", mannWhitneyU(trt, ctrl));",
      "const sofa = tbl.rows.map(r => Number(r[4]));",
      "const los  = tbl.rows.map(r => Number(r[7]));",
      "print(\"SOFA → 住院天数线性回归：\", linearRegression(sofa, los));",
      "```",
    ].join("\n");
  }
  if (head === "/summary") {
    return `**项目概览：${proj.name}**\n- 核心问题：${proj.researchQuestion || "尚未填写"}\n- 关联文献：${st.papers.length} 篇 · PDF 证据：${st.evidence.length} 条\n- 项目文件：${st.files.length} 个 · 活跃分支：${proj.branches.filter((b) => b.status !== "trashed").length} 条\n- 已核实结论：${proj.answers.length} 条 · 待办：${proj.tasks.filter((t) => t.status !== "done").length} 项`;
  }
  if (head === "/files") {
    return st.files.length
      ? `**项目文件（${st.files.length}）：**\n` + st.files.map((f) => `- \`${f.path}\` (${f.bytes} B)`).join("\n")
      : "项目目录暂无文件，可运行 `/sample` 加载示例文件包。";
  }
  if (head === "/sample") {
    const r = await plugin?.store?.populateSampleResearchPack?.(proj.id, false);
    return `已加载完整示例研究文件包：新建 **${r?.created?.length ?? 0}** 个文件，跳过 ${r?.skipped?.length ?? 0} 个已有文件。`;
  }
  if (head === "/stat") {
    const target = parts[1] || st.files.find((f) => f.kind === "table")?.path;
    if (!target) return "未找到 CSV 文件。请先运行 `/sample` 或指定路径，例如 `/stat data/sample_cohort_v2.csv`。";
    const { content } = await plugin.store.readProjectTextFile(proj.id, target);
    const tbl = parseDelimitedTable(content);
    const prof = profileTable(tbl);
    return `**数据画像** \`${target}\`（${tbl.rows.length} 行 × ${tbl.headers.length} 列）\n` +
      prof.map((p) => p.type === "number" ? `- \`${p.name}\`：均值 ${p.mean} ± ${p.sd}，中位数 ${p.median}（范围 ${p.min}–${p.max}）` : `- \`${p.name}\`：${p.unique} 类，缺失 ${p.missing}`).join("\n");
  }
  if (head === "/diff") {
    const a = parts[1] || "data/sample_cohort_v1.csv";
    const b = parts[2] || "data/sample_cohort_v2.csv";
    const ca = (await plugin.store.readProjectTextFile(proj.id, a)).content;
    const cb = (await plugin.store.readProjectTextFile(proj.id, b)).content;
    const d = diffTables(parseDelimitedTable(ca), parseDelimitedTable(cb), 0);
    return `**表格 Diff** \`${a}\` → \`${b}\`\n- 新增 ${d.addedRows.length} 行 · 删除 ${d.removedRows.length} 行 · 修改 ${d.changedCells.length} 处 · 未变 ${d.unchangedRowCount} 行\n` +
      d.changedCells.slice(0, 12).map((c) => `- \`${c.rowKey}.${c.column}\`：\`${c.before}\` → \`${c.after}\``).join("\n");
  }
  if (head === "/cite") {
    const q = parts.slice(1).join(" ").toLowerCase();
    const hits = st.papers.filter((p) => !q || `${p.title} ${p.authors} ${p.year} ${p.DOI}`.toLowerCase().includes(q));
    return hits.length
      ? `**匹配文献（${hits.length}）：**\n` + hits.slice(0, 10).map((p) => `- [@${p.citationKey}] ${p.title}（${p.year || "无年份"}）`).join("\n")
      : `未在已关联文献中找到包含「${q}」的条目。可前往「Zotero 文库」标签检索全库。`;
  }
  return null;
}

function buildWorkspaceTools(proj: ResearchProject, st: AppState) {
  const plugin = getPlugin();
  const defs = [
    { name: "list_files", description: "列出当前研究项目中的所有文件及大小", parameters: { type: "object", properties: {} } },
    { name: "read_file", description: "读取项目内的文本/CSV/代码/Markdown 文件内容", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
    { name: "write_file", description: "写入或新建项目内的文本/CSV/脚本/Markdown 文件", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" }, summary: { type: "string" } }, required: ["path", "content"] } },
    { name: "search_papers", description: "检索当前项目关联的 Zotero 文献元数据与摘要", parameters: { type: "object", properties: { query: { type: "string" } } } },
    { name: "read_paper_fulltext", description: "读取指定关联文献的 PDF 全文正文与批注（支持传入 citeKey、itemKey 或标题关键词）", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
    { name: "auto_fill_matrix", description: "从关联文献的 PDF 全文与摘要自动抽取并填充文献对比矩阵空白单元格", parameters: { type: "object", properties: {} } },
    { name: "run_js_stats", description: "运行内置零依赖 JS 统计代码（支持 parseCSV/profile/cor/ttest/mannWhitneyU/readFile/print）", parameters: { type: "object", properties: { code: { type: "string" } }, required: ["code"] } },
    { name: "record_answer", description: "向项目概览的「最新结论」面板记录一条核实结论", parameters: { type: "object", properties: { question: { type: "string" }, answer: { type: "string" } }, required: ["question", "answer"] } },
    { name: "add_task", description: "向项目待办清单添加一项研究任务", parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"] } },
  ];
  const execute = async (name: string, args: Record<string, any>): Promise<string> => {
    if (name === "list_files") {
      const fsList = await plugin.store.listProjectFiles(proj.id);
      return JSON.stringify(fsList.map((f: any) => ({ path: f.path, kind: f.kind, bytes: f.bytes })));
    }
    if (name === "read_file") {
      const r = await plugin.store.readProjectTextFile(proj.id, String(args.path || ""));
      return r.content.slice(0, 10000);
    }
    if (name === "write_file") {
      const res = await plugin.store.writeProjectTextFile(proj.id, String(args.path || ""), String(args.content || ""), {
        author: "agent",
        summary: String(args.summary || "智能体工具写入"),
      });
      return `已写入 ${args.path}（SHA-256: ${res.sha256.slice(0, 10)}）`;
    }
    if (name === "search_papers") {
      const q = String(args.query || "").toLowerCase();
      const hits = st.papers.filter((p) => !q || `${p.title} ${p.authors} ${p.year} ${p.abstractNote}`.toLowerCase().includes(q));
      return JSON.stringify(hits.slice(0, 12).map((p) => ({ citeKey: p.citationKey, title: p.title, authors: p.authors, year: p.year, DOI: p.DOI, abstract: p.abstractNote.slice(0, 300) })));
    }
    if (name === "read_paper_fulltext") {
      const q = String(args.query || "").trim().replace(/^@/, "").toLowerCase();
      const target =
        st.papers.find((p) => p.citationKey.toLowerCase() === q || p.key.toLowerCase() === q) ||
        st.papers.find((p) => p.title.toLowerCase().includes(q)) ||
        st.papers[0];
      if (!target) return "当前项目尚未关联任何文献。";
      const ft = await plugin?.zotero?.extractFullText?.(target.key, 25);
      return ft?.text
        ? `【${target.title} (@${target.citationKey}) · ${ft.charCount} 字 · 来源 ${ft.source}】\n${ft.text.slice(0, 10000)}`
        : `【${target.title} (@${target.citationKey})】\n摘要：${target.abstractNote || "暂无全文"}`;
    }
    if (name === "auto_fill_matrix") {
      const out = await runOfflineSlashCommand("/extract", proj, st);
      return out || "矩阵提取完成。";
    }
    if (name === "run_js_stats") {
      const r = await plugin.workers.runJs(String(args.code || ""), proj.id, st.papers);
      await plugin.store.recordRun(proj.id, { kind: "js", codeOrCmd: String(args.code || ""), ...r });
      return `exitCode=${r.exitCode}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}\nvars:${JSON.stringify(r.variables)}`;
    }
    if (name === "record_answer") {
      await plugin.store.upsertAnswer(proj.id, { question: String(args.question || ""), answer: String(args.answer || ""), status: "verified" });
      return "已记录至项目「最新结论」面板。";
    }
    if (name === "add_task") {
      await plugin.store.upsertTask(proj.id, { title: String(args.title || ""), owner: "agent", status: "todo" });
      return "已添加到待办事项。";
    }
    return `未知工具：${name}`;
  };
  return { defs, execute };
}

function openExternalSkillPicker(
  anchor: HTMLElement,
  proj: ResearchProject,
  st: AppState,
  onChanged: () => void,
): void {
  const plugin = getPlugin();
  const root = document.getElementById("popover-root")!;
  root.textContent = "";
  const backdrop = el("div", { class: "pop-backdrop" });
  const pop = el("div", { class: "nav-tools-pop", style: "width:356px;max-height:74vh;" });
  const rect = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 368, rect.left - 80))}px`;
  pop.style.bottom = `${Math.max(12, window.innerHeight - rect.top + 6)}px`;

  let scope: "for-antigravity" | "for-codex" | "all" | "antigravity" | "codex" | "agents" | "claude" =
    agentMode === "antigravity" ? "for-antigravity" : agentMode === "codex" ? "for-codex" : "all";

  const head = el("div", { class: "row", style: "justify-content:space-between;padding:4px 6px;" });
  head.appendChild(el("strong", { style: "font-size:12.5px;" }, "挂载本机软件技能（SKILL.md）"));
  const bRescan = el("button", { type: "button", class: "small-button" }, "重新扫描");
  head.appendChild(bRescan);

  const qInp = el("input", {
    type: "search",
    placeholder: "搜索 Antigravity / Codex / .agents 技能（如 审稿 / mimic / pubmed）…",
    style: "width:100%;padding:5px 9px;font-size:12px;",
  }) as HTMLInputElement;

  const filterRow = el("div", { class: "row", style: "gap:4px;padding:2px 2px 4px;" });
  const listEl = el("div", { class: "col", style: "gap:4px;max-height:310px;overflow-y:auto;padding:2px;" });
  listEl.appendChild(el("div", { style: "padding:14px;text-align:center;font-size:12px;color:var(--color-meta);" }, "正在自动搜索本机软件技能…"));

  const renderScopeChips = (counts?: Record<string, number>) => {
    filterRow.textContent = "";
    const defs: Array<[typeof scope, string]> = [
      ["for-antigravity", `Antigravity 适配${counts ? ` (${(counts.antigravity || 0) + (counts.agents || 0)})` : ""}`],
      ["for-codex", `Codex 适配${counts ? ` (${(counts.codex || 0) + (counts.agents || 0)})` : ""}`],
      ["all", `全部${counts ? ` (${Object.values(counts).reduce((a, b) => a + b, 0)})` : ""}`],
      ["claude", `Claude${counts ? ` (${counts.claude || 0})` : ""}`],
    ];
    for (const [id, lbl] of defs) {
      const b = el("button", { type: "button", class: `files-filter${scope === id ? " on" : ""}` }, lbl);
      b.addEventListener("click", () => { scope = id; void loadList(false); });
      filterRow.appendChild(b);
    }
  };

  const loadList = async (force: boolean) => {
    if (!plugin?.skills?.searchExternal) {
      listEl.textContent = "未连接到本机技能扫描模块。";
      return;
    }
    try {
      const res = await plugin.skills.searchExternal({
        query: qInp.value.trim(),
        sourceApp: scope,
        limit: 40,
        force,
        projectId: proj.id,
      });
      renderScopeChips(res.report?.counts);
      listEl.textContent = "";
      if (!res.matches?.length) {
        listEl.appendChild(el("div", { style: "padding:18px;text-align:center;font-size:12px;color:var(--color-meta);" }, "当前过滤条件下未找到匹配技能。"));
        return;
      }
      for (const sk of res.matches as ExternalSkillInfo[]) {
        const mounted = mountedExternalSkills.has(sk.filePath);
        const card = el("div", {
          class: "clip-card",
          style: `padding:7px 9px;gap:4px;cursor:pointer;border-left-color:${sk.sourceApp === "antigravity" ? "#5046c8" : sk.sourceApp === "codex" ? "#168361" : "#a96210"};`,
        });
        const top = el("div", { class: "row", style: "justify-content:space-between;gap:6px;" });
        top.append(
          el("strong", { style: "font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" }, sk.name),
          el("span", { class: `pill ${mounted ? "pill-ok" : "pill-accent"}` }, mounted ? "已挂载 ✓" : SOURCE_APP_BADGE[sk.sourceApp] || sk.sourceApp),
        );
        const desc = el("div", { style: "font-size:11px;color:var(--color-meta);line-height:1.4;" }, (sk.description || sk.sourceLabel).slice(0, 110));
        const acts = el("div", { class: "row", style: "justify-content:space-between;margin-top:2px;" });
        acts.appendChild(el("span", { style: "font-size:10.5px;color:var(--color-meta);" }, sk.sourceLabel));
        const rBtns = el("div", { class: "row", style: "gap:4px;" });
        const bMount = el("button", { type: "button", class: `small-button ${mounted ? "danger-btn" : "verified-btn"}` }, mounted ? "取消挂载" : "+ 挂载到对话");
        bMount.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (mountedExternalSkills.has(sk.filePath)) mountedExternalSkills.delete(sk.filePath);
          else mountedExternalSkills.set(sk.filePath, sk);
          onChanged();
          void loadList(false);
        });
        const bImp = el("button", { type: "button", class: "small-button" }, "导入项目");
        bImp.addEventListener("click", async (ev) => {
          ev.stopPropagation();
          await plugin.skills.importExternalToProject(proj.id, sk);
          st.toast(`已导入技能「${sk.name}」并同步至 .agents/skills/`);
          await st.reload({ soft: true });
        });
        rBtns.append(bMount, bImp);
        acts.appendChild(rBtns);
        card.append(top, desc, acts);
        listEl.appendChild(card);
      }
    } catch (err) {
      listEl.textContent = `扫描失败：${err}`;
    }
  };

  bRescan.addEventListener("click", () => void loadList(true));
  qInp.addEventListener("input", () => void loadList(false));
  backdrop.addEventListener("click", () => { root.textContent = ""; });
  pop.append(head, qInp, filterRow, listEl);
  root.append(backdrop, pop);
  renderScopeChips();
  void loadList(false);
  qInp.focus();
}

function renderAgentDrawer(drawerEl: HTMLElement, proj: ResearchProject, st: AppState): void {
  const plugin = getPlugin();
  drawerEl.textContent = "";

  const aiCfg = plugin?.native?.getSettings?.() || {};
  agyModeSel = aiCfg.agyMode || agyModeSel;
  codexSandboxSel = aiCfg.codexSandbox || codexSandboxSel;

  if (!runtimeProbeStarted && plugin?.workers?.discoverRuntimes) {
    runtimeProbeStarted = true;
    void plugin.workers.discoverRuntimes({ force: false, probeVersions: false }).then((rep: any) => {
      cachedRuntimeProbe = rep;
      if (st.drawer === "agent") renderAgentDrawer(drawerEl, proj, st);
    }).catch(() => {});
  }

  const agyReady = Boolean(aiCfg.agyPath || cachedRuntimeProbe?.agy?.available);
  const codexReady = Boolean(aiCfg.codexPath || cachedRuntimeProbe?.codex?.available);

  if (!agentMode) {
    agentMode = agyReady
      ? "antigravity"
      : codexReady
        ? "codex"
        : aiCfg.aiEnabled
          ? "api"
          : aiCfg.cliAgentCmd
            ? "cli"
            : "offline";
  }

  const flat = flattenBranchTree(proj.branches, { includeTrashed: st.showTrashedBranches });
  if (!st.activeBranchId || !proj.branches.some((b) => b.id === st.activeBranchId)) {
    st.activeBranchId = flat[0]?.branch.id || proj.branches[0]?.id || null;
  }
  const activeBr = proj.branches.find((b) => b.id === st.activeBranchId) || proj.branches[0];

  const head = el("div", { class: "drawer-head" });
  const sel = el("select", { class: "drawer-branch-sel", title: L("切换对话分支", "Switch Branch") }) as HTMLSelectElement;
  for (const { branch, depth } of flat) {
    const indent = depth > 0 ? `${"　".repeat(Math.min(depth, 6))}↳ ` : "";
    const opt = el("option", { value: branch.id }, `${indent}${branch.title} (${branchStatusLabel(branch.status)})`);
    if (branch.id === activeBr?.id) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.addEventListener("change", () => { st.activeBranchId = sel.value; st.render(); });

  const btnSpawn = el("button", { type: "button", class: "icon-button", title: L("从当前分支派生子分支", "Spawn Sub-branch") });
  btnSpawn.appendChild(icon("research", 15));
  btnSpawn.addEventListener("click", async () => {
    if (!activeBr) return;
    const res = await modalForm({
      title: L(`派生子分支（父级：${activeBr.title}）`, `Spawn Sub-branch (Parent: ${activeBr.title})`),
      note: L(`递归分支最多支持 ${BRANCH_LIMITS.maxDepth} 层，自动冻结当前父级上下文 SHA-256 快照并同步至 Zotero 子分类。`, `Up to ${BRANCH_LIMITS.maxDepth} levels. Freezes a SHA-256 parent context snapshot & creates a Zotero subcollection.`),
      fields: [
        { key: "title", label: L("子分支标题", "Sub-branch Title"), placeholder: L("例如：敏感性分析验证", "e.g., Sensitivity Analysis"), required: true },
        { key: "goal", label: L("分支目标", "Branch Goal"), type: "textarea", placeholder: L("说明此子分支要验证的问题或假设…", "Describe what this sub-branch investigates…") },
      ],
      submitLabel: L("创建子分支", "Create Sub-branch"),
    });
    if (!res) return;
    try {
      const lastMsgId = activeBr.messages[activeBr.messages.length - 1]?.id ?? null;
      const br = await plugin?.store?.addBranch?.(proj.id, res.title.trim(), activeBr.id, res.goal.trim(), lastMsgId);
      if (br) st.activeBranchId = br.id;
      st.toast(L("已创建子分支并冻结父级上下文快照。", "Created sub-branch with parent SHA-256 snapshot."));
      await st.reload();
    } catch (err) {
      st.showError(L(`创建子分支失败：${err}`, `Failed to create sub-branch: ${err}`));
    }
  });

  const btnClose = el("button", { type: "button", class: "icon-button", title: L("关闭智能体面板", "Close Agent Drawer") });
  btnClose.appendChild(icon("close", 15));
  btnClose.addEventListener("click", () => { st.drawer = null; st.render(); });

  head.append(sel, btnSpawn, btnClose);
  drawerEl.appendChild(head);

  const body = el("div", { class: "drawer-body" });
  drawerEl.appendChild(body);

  if (!activeBr) {
    body.appendChild(el("div", { class: "empty-state" }, "暂无对话分支。"));
    return;
  }

  const activeSnap = (activeBr.snapshots || []).find((s) => s.id === activeBr.activeSnapshotId) || activeBr.snapshots?.[activeBr.snapshots.length - 1] || null;
  if (activeBr.parentId) {
    const snapCard = el("div", { class: "surface-card col", style: "padding:9px 11px;background:var(--color-canvas);gap:6px;" });
    snapCard.appendChild(
      el("div", { style: "font-size:11.5px;color:var(--color-accent-strong);font-weight:600;" },
        activeSnap
          ? `继承上下文快照 #${activeBr.snapshots.length}/${BRANCH_LIMITS.maxSnapshotsPerBranch} · SHA-256: ${activeSnap.sha256.slice(0, 10)}`
          : "尚未同步父级上下文快照",
      ),
    );
    const snapActs = el("div", { class: "row" });
    const bSync = el("button", { type: "button", class: "small-button" }, "同步父对话上下文");
    bSync.addEventListener("click", async () => {
      try {
        await plugin?.store?.syncBranchParentSnapshot?.(proj.id, activeBr.id);
        st.toast("已同步父对话最新上下文快照。");
        await st.reload();
      } catch (err) {
        st.showError(`同步失败：${err}`);
      }
    });
    const bHo = el("button", { type: "button", class: "small-button primary" }, "向父对话交回结果");
    bHo.addEventListener("click", async () => {
      const res = await modalForm({
        title: "向父对话交回结果",
        note: "可附带项目相对文件路径（逗号分隔，最多 8 个），系统自动记录 SHA-256 校验值。",
        fields: [
          { key: "summary", label: "结果摘要", type: "textarea", defaultValue: activeBr.handoffNote || "", placeholder: "概述发现、生成文件、核查情况与存疑之处…", required: true },
          { key: "files", label: "结果文件路径（可选）", placeholder: "例如：matrix.csv, data/sample_cohort_v2.csv" },
        ],
        submitLabel: "提交给父对话",
      });
      if (!res) return;
      const paths = res.files ? res.files.split(",").map((s) => s.trim()).filter(Boolean) : [];
      try {
        await plugin?.store?.submitBranchHandoff?.(proj.id, activeBr.id, { summary: res.summary.trim(), filePaths: paths });
        st.toast("结果已提交至父级收件箱。");
        await st.reload();
      } catch (err) {
        st.showError(`交回失败：${err}`);
      }
    });
    snapActs.append(bSync, bHo);
    if (activeSnap) {
      const sDet = el("details");
      sDet.append(
        el("summary", { style: "font-size:11px;color:var(--color-muted);cursor:pointer;" }, "展开查看继承的父级快照内容"),
        el("pre", { class: "console-out", style: "max-height:140px;margin-top:4px;font-size:11px;" }, activeSnap.content),
      );
      snapCard.append(snapActs, sDet);
    } else {
      snapCard.appendChild(snapActs);
    }
    body.appendChild(snapCard);
  }

  if (activeBr.handoffs?.length) {
    const inbox = el("div", { class: "surface-card col", style: "padding:9px 11px;gap:6px;" });
    inbox.appendChild(el("strong", { style: "font-size:12px;" }, L(`父级收件箱（${activeBr.handoffs.length}）`, `Parent Inbox (${activeBr.handoffs.length})`)));
    for (const ho of activeBr.handoffs) {
      const hc = el("div", { class: "clip-card", style: "padding:8px 10px;" });
      const top = el("div", { class: "row", style: "justify-content:space-between;" });
      const rBadges = el("div", { class: "row", style: "gap:4px;" });
      const stBadge = el("span", { class: "pill" }, L("校验中…", "Checking…"));
      rBadges.append(
        el("span", { class: `pill ${ho.decision === "accepted" ? "pill-ok" : ho.decision === "revision_requested" ? "pill-err" : "pill-warn"}` }, handoffStatusLabel(ho.decision)),
        stBadge,
      );
      top.append(el("strong", { style: "font-size:12px;" }, ho.fromBranchTitle), rBadges);
      void plugin?.store?.checkHandoffStale?.(proj.id, ho).then((r: { stale: boolean; reasons: string[] }) => {
        stBadge.className = `pill ${r.stale ? "pill-err" : "pill-ok"}`;
        stBadge.textContent = r.stale ? L("已过期", "Stale") : L("SHA-256 有效", "SHA-256 Valid");
        if (r.reasons?.length) stBadge.title = r.reasons.join("\n");
      });
      hc.append(top, el("div", { style: "font-size:12px;" }, ho.summary));
      if (ho.decision === "pending") {
        const br = el("div", { class: "row" });
        const bAcc = el("button", { type: "button", class: "small-button verified-btn" }, L("接纳结果", "Accept"));
        bAcc.addEventListener("click", async () => {
          const note = await modalPrompt(L("接纳结果", "Accept Handoff"), L("审阅意见（可选）", "Review note (optional)"), L("核验通过", "Verified"));
          await plugin?.store?.reviewBranchHandoff?.(proj.id, activeBr.id, ho.id, "accepted", note || "");
          st.toast(L("已接纳子分支结果。", "Accepted handoff."));
          await st.reload();
        });
        const bRev = el("button", { type: "button", class: "small-button danger-btn" }, L("要求修改", "Request Changes"));
        bRev.addEventListener("click", async () => {
          const note = await modalPrompt(L("要求修改", "Request Changes"), L("请说明需修改或核查的内容", "Describe requested changes"), "", L("例如：补充缺失值敏感性分析", "e.g., Add missing-data sensitivity check"));
          if (!note) return;
          await plugin?.store?.reviewBranchHandoff?.(proj.id, activeBr.id, ho.id, "revision_requested", note);
          st.toast(L("已退回并要求修改。", "Changes requested."));
          await st.reload();
        });
        br.append(bAcc, bRev);
        hc.appendChild(br);
      }
      inbox.appendChild(hc);
    }
    body.appendChild(inbox);
  }

  if (!activeBr.messages.length) {
    const hero = el("div", { class: "empty-state", style: "margin:auto 0;padding:24px 12px;" });
    const icoBox = el("div", { class: "empty-symbol" });
    icoBox.appendChild(icon("prompt", 22));
    hero.append(
      icoBox,
      el("strong", { style: "color:var(--color-ink);font-size:15px;" }, L(`在「${proj.name}」中探索与执行`, `Explore in "${proj.name}"`)),
      el("span", {}, L(
        "现已支持原生直连本机 Antigravity (agy) 与 OpenAI Codex 智能体，自动搜索并挂载对应软件中的 SKILL.md 技能；同时内置流式 AI API 与离线指令（/help、/skills、/stat、/extract、/audit）。",
        "Connect directly to local Antigravity (agy), OpenAI Codex, streaming AI APIs, or offline research commands (/help, /skills, /stat, /extract, /audit).",
      )),
    );
    body.appendChild(hero);
  } else {
    for (const m of activeBr.messages) {
      const b = el("div", { class: "msg-bubble", "data-role": m.role });
      const roleLbl = m.role === "user" ? L("我", "You") : m.role === "assistant" ? L("智能体", "Agent") : L("研究笔记", "Note");
      const meta = el("div", { class: "msg-meta" });
      meta.appendChild(el("span", {}, `${roleLbl} · ${relativeTimeLabel(m.createdAt)}`));
      const mActs = el("div", { class: "row", style: "gap:2px;" });
      if (m.role !== "user") {
        const bAns = el("button", { type: "button", class: "text-button", style: "font-size:11px;padding:1px 4px;" }, L("存为结论", "Save Finding"));
        bAns.addEventListener("click", async () => {
          await plugin?.store?.upsertAnswer?.(proj.id, { question: `${activeBr.title} — ${L("摘录结论", "Finding")}`, answer: m.content, status: "verified" });
          st.toast(L("已保存到「概览 → 最新结论」。", "Saved to Overview Findings."));
          await st.reload({ soft: true });
        });
        const bMs = el("button", { type: "button", class: "text-button", style: "font-size:11px;padding:1px 4px;" }, L("写入终稿", "To Manuscript"));
        bMs.addEventListener("click", () => void st.insertIntoTargetEditor(m.content, proj, L("终稿写作", "Manuscript")));
        mActs.append(bAns, bMs);
      }
      const bFork = el("button", { type: "button", class: "text-button", style: "font-size:11px;padding:1px 4px;" }, L("从此派生", "Fork"));
      bFork.addEventListener("click", async () => {
        const title = await modalPrompt(L("从此消息派生子分支", "Fork Sub-branch"), L("子分支标题", "Sub-branch Title"), "", L("例如：独立验证此处结论", "e.g., Verify this result"));
        if (!title) return;
        const br = await plugin?.store?.addBranch?.(proj.id, title, activeBr.id, "", m.id);
        if (br) st.activeBranchId = br.id;
        st.toast(L("已从所选消息派生子分支。", "Forked sub-branch."));
        await st.reload();
      });
      mActs.appendChild(bFork);
      meta.appendChild(mActs);
      const mdBody = el("div", { class: "ms-preview", style: "border:0;background:transparent;padding:0;font-size:12.8px;" });
      renderSafeMarkdown(mdBody, m.content);
      b.append(meta, mdBody);
      body.appendChild(b);
    }
    body.scrollTop = body.scrollHeight;
  }

  const compWrap = el("div", { class: "drawer-composer-wrap" });
  const modeBar = el("div", { class: "row", style: "justify-content:space-between;margin-bottom:6px;gap:5px;flex-wrap:wrap;" });
  const agyVer = cachedRuntimeProbe?.agy?.version ? ` v${cachedRuntimeProbe.agy.version}` : "";
  const codexVer = cachedRuntimeProbe?.codex?.version ? ` v${cachedRuntimeProbe.codex.version}` : "";
  const mSel = el("select", { style: "padding:3px 6px;font-size:11.5px;flex:1;min-width:170px;" }) as HTMLSelectElement;
  for (const [v, l] of [
    ["antigravity", L(`Antigravity 智能体 (agy${agyVer}${agyReady ? " ✓" : " · 待寻路"})`, `Antigravity Agent (agy${agyVer}${agyReady ? " ✓" : ""})`)],
    ["codex", L(`Codex 智能体 (codex${codexVer}${codexReady ? " ✓" : " · 待寻路"})`, `Codex Agent (codex${codexVer}${codexReady ? " ✓" : ""})`)],
    ["api", L(`AI API + 工作区工具（${aiCfg?.aiEnabled ? aiCfg.aiModel : "未启用"}）`, `AI API + Tools (${aiCfg?.aiEnabled ? aiCfg.aiModel : "Off"})`)],
    ["cli", L(`其他 CLI 智能体（${aiCfg?.cliAgentCmd ? aiCfg.cliAgentCmd.split(/[\\/]/).pop() : "Claude/Gemini"}）`, `Other CLI (${aiCfg?.cliAgentCmd ? aiCfg.cliAgentCmd.split(/[\\/]/).pop() : "Claude/Gemini"})`)],
    ["offline", L("离线科研指令 / 笔记（/stat /diff /skills）", "Offline Commands / Notes (/stat /diff /skills)")],
  ] as const) {
    const o = el("option", { value: v }, l);
    if (agentMode === v) o.selected = true;
    mSel.appendChild(o);
  }
  mSel.addEventListener("change", () => { agentMode = mSel.value as AgentMode; renderAgentDrawer(drawerEl, proj, st); });

  const bExtSkills = el("button", { type: "button", class: "small-button verified-btn", title: L("自动搜索并挂载本机 Antigravity / Codex / .agents / Claude 技能", "Search & mount local Antigravity / Codex / .agents / Claude skills") }, L(`软件技能${mountedExternalSkills.size ? ` (${mountedExternalSkills.size})` : ""}`, `Skills${mountedExternalSkills.size ? ` (${mountedExternalSkills.size})` : ""}`));
  bExtSkills.addEventListener("click", (ev) => {
    ev.stopPropagation();
    openExternalSkillPicker(bExtSkills, proj, st, () => renderAgentDrawer(drawerEl, proj, st));
  });

  const bEnv = el("button", { type: "button", class: "small-button", title: L("自动寻找本机 Antigravity / Codex / R / Python 路径", "Auto-detect Antigravity / Codex / R / Python") }, L("寻路", "Paths"));
  bEnv.addEventListener("click", () => openRuntimeSettingsModal(st));
  modeBar.append(mSel, bExtSkills, bEnv);

  if (agentMode === "antigravity") {
    const subRow = el("div", { class: "row", style: "justify-content:space-between;margin-bottom:5px;font-size:11px;color:var(--color-meta);" });
    subRow.appendChild(el("span", {}, L("Antigravity 执行模式（自动读取项目目录 + 挂载技能）：", "Antigravity mode (auto-reads project + mounted skills):")));
    const subSel = el("select", { style: "padding:1px 6px;font-size:11px;" }) as HTMLSelectElement;
    for (const [v, zh, en] of [["auto", "auto · 自动安全执行", "auto · Safe Auto"], ["accept-edits", "accept-edits · 仅自动编辑", "accept-edits · Auto Edits"], ["plan", "plan · 仅规划分析", "plan · Plan Only"]] as const) {
      const o = el("option", { value: v }, L(zh, en));
      if (agyModeSel === v) o.selected = true;
      subSel.appendChild(o);
    }
    subSel.addEventListener("change", () => {
      agyModeSel = subSel.value as any;
      plugin?.native?.setPref?.("extensions.zotero.rhoZotero.agyMode", agyModeSel);
    });
    subRow.appendChild(subSel);
    compWrap.append(modeBar, subRow);
  } else if (agentMode === "codex") {
    const subRow = el("div", { class: "row", style: "justify-content:space-between;margin-bottom:5px;font-size:11px;color:var(--color-meta);" });
    subRow.appendChild(el("span", {}, L("Codex 沙箱策略（自动 --skip-git-repo-check）：", "Codex sandbox (auto --skip-git-repo-check):")));
    const subSel = el("select", { style: "padding:1px 6px;font-size:11px;" }) as HTMLSelectElement;
    for (const [v, zh, en] of [["workspace-write", "workspace-write · 可读写项目", "workspace-write"], ["read-only", "read-only · 只读分析", "read-only"]] as const) {
      const o = el("option", { value: v }, L(zh, en));
      if (codexSandboxSel === v) o.selected = true;
      subSel.appendChild(o);
    }
    subSel.addEventListener("change", () => {
      codexSandboxSel = subSel.value as any;
      plugin?.native?.setPref?.("extensions.zotero.rhoZotero.codexSandbox", codexSandboxSel);
    });
    subRow.appendChild(subSel);
    compWrap.append(modeBar, subRow);
  } else {
    compWrap.appendChild(modeBar);
  }

  // Show pinned Code / Table / Chart / Figure inspection items right above composer
  if (st.analysisContext.length > 0 || st.selectedDataRows.length > 0) {
    const ctxBox = el("div", { class: "ctx-basket-strip" });
    const ctxHead = el("div", { class: "row", style: "justify-content:space-between;width:100%;font-size:11px;color:var(--color-accent-strong);font-weight:600;" });
    ctxHead.appendChild(el("span", {}, L(`已挂载分析焦点（${st.analysisContext.length} 项${st.selectedDataRows.length ? ` · ${st.selectedDataRows.length} 行` : ""}）`, `Pinned Analysis Focus (${st.analysisContext.length}${st.selectedDataRows.length ? ` · ${st.selectedDataRows.length} rows` : ""})`)));
    const bClrCtx = el("button", { type: "button", class: "ghost-btn", style: "min-height:16px;padding:0 4px;font-size:10.5px;" }, L("清空", "Clear"));
    bClrCtx.addEventListener("click", () => {
      st.analysisContext = [];
      st.selectedDataRows = [];
      renderAgentDrawer(drawerEl, proj, st);
    });
    ctxHead.appendChild(bClrCtx);
    ctxBox.appendChild(ctxHead);

    const chipsRow = el("div", { class: "row", style: "gap:4px;width:100%;" });
    const kindIcon: Record<string, string> = {
      run: "▶",
      table: "▦",
      column: "▥",
      row: "▤",
      chart: "◔",
      figure: "🖼",
      region: "⌖",
    };
    for (const ci of st.analysisContext) {
      const chip = el("span", { class: "pill pill-accent", title: `${ci.filePath ? `${ci.filePath}\n` : ""}${ci.detail.slice(0, 260)}` });
      chip.append(document.createTextNode(`${kindIcon[ci.kind] || "•"} ${ci.title.slice(0, 22)}${ci.title.length > 22 ? "…" : ""} `));
      const x = el("button", { type: "button", class: "ghost-btn", style: "min-height:14px;padding:0 3px;font-size:11px;color:inherit;" }, "×");
      x.addEventListener("click", () => {
        st.analysisContext = st.analysisContext.filter((k) => k.id !== ci.id);
        renderAgentDrawer(drawerEl, proj, st);
      });
      chip.appendChild(x);
      chipsRow.appendChild(chip);
    }
    if (st.selectedDataRows.length > 0) {
      chipsRow.appendChild(el("span", { class: "pill pill-ok" }, L(`已选数据 ${st.selectedDataRows.length} 行`, `${st.selectedDataRows.length} selected row(s)`)));
    }
    ctxBox.appendChild(chipsRow);
    compWrap.appendChild(ctxBox);
  }

  // Show mounted external software skills as removable chips right above the composer
  if (mountedExternalSkills.size > 0) {
    const mRow = el("div", { class: "row", style: "gap:4px;margin-bottom:5px;" });
    for (const sk of mountedExternalSkills.values()) {
      const chip = el("span", { class: "pill pill-ok", title: `${sk.sourceLabel}\n${sk.filePath}` });
      chip.append(document.createTextNode(`[${SOURCE_APP_BADGE[sk.sourceApp] || sk.sourceApp}] ${sk.name} `));
      const x = el("button", { type: "button", class: "ghost-btn", style: "min-height:14px;padding:0 3px;font-size:11px;color:inherit;" }, "×");
      x.addEventListener("click", () => { mountedExternalSkills.delete(sk.filePath); renderAgentDrawer(drawerEl, proj, st); });
      chip.appendChild(x);
      mRow.appendChild(chip);
    }
    compWrap.appendChild(mRow);
  }

  const card = el("div", { class: "composer-card" });
  const placeholderByMode: Record<AgentMode, string> = {
    antigravity: L("向 Antigravity (agy) 下达科研任务（键入 / 或 $ 自动搜索 Antigravity & .agents 技能库）…", "Ask Antigravity (agy) to analyze or edit (type / or $ to search skills)…"),
    codex: L("向 Codex 下达科研/统计代码任务（键入 / 或 $ 自动搜索 Codex & .agents 技能库）…", "Ask Codex to run analyses or scripts (type / or $ to search skills)…"),
    api: L("向流式 AI API 提问或调用工作区工具（键入 / 或 $ 搜索技能）…", "Ask streaming AI API with workspace tools (type / or $ for skills)…"),
    cli: L("向本机 CLI 智能体提问（键入 / 或 $ 搜索技能）…", "Prompt local CLI agent (type / or $ for skills)…"),
    offline: L("输入笔记，或输入 /help、/skills、/stat、/diff、/extract、/audit 执行离线科研指令…", "Add a note, or run /help, /skills, /stat, /diff, /extract, /audit…"),
  };
  const ta = el("textarea", { placeholder: placeholderByMode[agentMode] }) as HTMLTextAreaElement;
  if (draftComposerText) {
    ta.value = draftComposerText;
  }
  st.registerEditor(ta, `${L("分支", "Branch")}: ${activeBr.title}`, proj.id);
  const acPop = el("div", { class: "skill-ac-pop", hidden: true });

  let acSeq = 0;
  ta.addEventListener("input", () => {
    draftComposerText = ta.value;
    const val = ta.value;
    const pos = ta.selectionStart ?? val.length;
    const m = /([/$])([^\s/$]*)$/.exec(val.slice(0, pos));
    if (!m) { acPop.hidden = true; return; }
    const q = m[2].toLowerCase();
    const mySeq = ++acSeq;
    const localHits = proj.skills
      .filter((s) => s.enabled && (!q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)))
      .slice(0, 6);

    const drawAc = (extHits: ExternalSkillInfo[]) => {
      if (mySeq !== acSeq) return;
      if (!localHits.length && !extHits.length) { acPop.hidden = true; return; }
      acPop.textContent = "";
      for (const sk of localHits) {
        const item = el("button", { type: "button", class: "skill-ac-item" });
        item.append(el("strong", {}, `[项目] ${sk.name}`), el("span", { style: "color:var(--color-meta);" }, `${m[1]}${sk.name}`));
        item.addEventListener("click", () => {
          const start = pos - m[0].length;
          ta.value = `${ta.value.slice(0, start)}${m[1]}${sk.name} ${ta.value.slice(pos)}`;
          acPop.hidden = true;
          ta.focus();
        });
        acPop.appendChild(item);
      }
      for (const sk of extHits) {
        const item = el("button", { type: "button", class: "skill-ac-item", title: sk.description || sk.sourceLabel });
        item.append(
          el("strong", { style: "color:var(--color-accent-strong);" }, `[${SOURCE_APP_BADGE[sk.sourceApp] || sk.sourceApp}] ${sk.name}`),
          el("span", { style: "color:var(--color-meta);font-size:11px;" }, "+ 挂载"),
        );
        item.addEventListener("click", () => {
          mountedExternalSkills.set(sk.filePath, sk);
          const start = pos - m[0].length;
          ta.value = `${ta.value.slice(0, start)}${m[1]}${sk.name} ${ta.value.slice(pos)}`;
          acPop.hidden = true;
          st.toast(`已挂载 ${SOURCE_APP_BADGE[sk.sourceApp] || sk.sourceApp} 技能「${sk.name}」`);
          ta.focus();
        });
        acPop.appendChild(item);
      }
      acPop.hidden = false;
    };

    drawAc([]);
    if (plugin?.skills?.searchExternal) {
      const scope = agentMode === "antigravity" ? "for-antigravity" : agentMode === "codex" ? "for-codex" : "all";
      void plugin.skills.searchExternal({ query: q, sourceApp: scope, limit: 8, projectId: proj.id })
        .then((res: any) => drawAc(res?.matches || []))
        .catch(() => {});
    }
  });

  const foot = el("div", { class: "composer-foot" });
  const statusSpan = el("span", { style: "font-size:11px;color:var(--color-meta);" },
    L(
      `技能 ${proj.skills.filter((s) => s.enabled).length}${st.selectedDataRows.length ? ` · 选区 ${st.selectedDataRows.length} 行` : ""}`,
      `Skills ${proj.skills.filter((s) => s.enabled).length}${st.selectedDataRows.length ? ` · ${st.selectedDataRows.length} rows` : ""}`,
    ),
  );
  const btns = el("div", { class: "row", style: "gap:5px;" });

  const bCite = el("button", { type: "button", class: "small-button", title: L("从 Zotero 插入引用键或 CSL 引文", "Insert Zotero citation") }, L("引用", "Cite"));
  bCite.addEventListener("click", () => st.openCiteModal(ta, proj));

  const bExportNote = el("button", { type: "button", class: "small-button", title: L("将当前分支对话存为 Zotero 独立笔记", "Save branch transcript as Zotero note") }, L("存 Zotero", "Save Note"));
  bExportNote.addEventListener("click", async () => {
    const content = `# ${activeBr.title}\n\n${activeBr.messages.map((m) => `[${m.role}] ${m.content}`).join("\n\n")}`;
    await createStandaloneZoteroNote(activeBr.title, content || ta.value || L("空分支", "Empty branch"));
  });

  const bNote = el("button", { type: "button", class: "small-button" }, L("存为笔记", "Note"));
  bNote.addEventListener("click", async () => {
    const txt = ta.value.trim();
    if (!txt) return;
    await plugin?.store?.appendBranchMessage?.(proj.id, activeBr.id, "note", txt, st.papers.map((p) => p.key));
    ta.value = "";
    draftComposerText = "";
    await st.reload();
  });

  const bStop = el("button", { type: "button", class: "small-button danger-btn", hidden: true }, L("停止", "Stop"));
  bStop.addEventListener("click", () => {
    plugin?.native?.abortAi?.();
    void plugin?.workers?.interrupt?.();
  });

  const bSend = el("button", { type: "button", class: "small-button primary", title: "执行或发送（Ctrl+Enter）" });
  bSend.appendChild(icon("send", 13, 2.1));

  const executeSend = async () => {
    const txt = ta.value.trim();
    if (!txt) return;

    // 1. Offline slash commands ALWAYS work in every mode!
    const slashOut = await runOfflineSlashCommand(txt, proj, st).catch((e) => `指令执行失败：${e}`);
    if (slashOut !== null) {
      await plugin?.store?.appendBranchMessage?.(proj.id, activeBr.id, "user", txt, st.papers.map((p) => p.key));
      await plugin?.store?.appendBranchMessage?.(proj.id, activeBr.id, "assistant", slashOut, st.papers.map((p) => p.key));
      ta.value = "";
      draftComposerText = "";
      await st.reload();
      return;
    }

    if (agentMode === "offline") {
      await plugin?.store?.appendBranchMessage?.(proj.id, activeBr.id, "note", txt, st.papers.map((p) => p.key));
      ta.value = "";
      draftComposerText = "";
      st.toast("已保存为分支研究笔记（输入 /help 可查看离线指令，或切换 AI API / 本机 CLI 模式）。");
      await st.reload();
      return;
    }

    bSend.disabled = true;
    bStop.hidden = false;
    try {
      // Load full content of any mounted external software skills (Antigravity / Codex / .agents / Claude)
      const mountedSkillPayloads: Array<{ name: string; content: string }> = [];
      for (const sk of mountedExternalSkills.values()) {
        try {
          const raw = (await plugin?.skills?.readExternal?.(sk.filePath)) || sk.description;
          mountedSkillPayloads.push({
            name: `${sk.name} [${SOURCE_APP_BADGE[sk.sourceApp] || sk.sourceApp} · ${sk.filePath}]`,
            content: String(raw).slice(0, 6000),
          });
        } catch {
          mountedSkillPayloads.push({ name: sk.name, content: sk.description });
        }
      }

      const ancestors = getBranchAncestors(proj.branches, activeBr.id);
      const sysPrompt = buildResearchContextPrompt({
        projectName: proj.name,
        researchQuestion: proj.researchQuestion,
        falsifier: proj.falsifier,
        ancestors,
        branch: activeBr,
        activeSnapshot: activeSnap,
        skills: [
          ...proj.skills.filter((s) => s.enabled).map((s) => ({ name: s.name, content: s.content })),
          ...mountedSkillPayloads,
        ],
        papers: st.papers.map((p) => ({ citationKey: p.citationKey, title: p.title, year: p.year, abstract: p.abstractNote, DOI: p.DOI })),
        clips: st.evidence.map((e) => ({ citationKey: e.citationKey, pageLabel: e.pageLabel, text: e.text, comment: e.comment })),
        selectedDataRows: st.selectedDataRows,
        analysisContext: st.analysisContext.map((c) => ({ kind: c.kind, title: c.title, filePath: c.filePath, detail: c.detail })),
      });

      if (agentMode === "antigravity" || agentMode === "codex" || agentMode === "cli") {
        await plugin.store.appendBranchMessage(proj.id, activeBr.id, "user", txt, st.papers.map((p) => p.key));
        ta.value = "";
        draftComposerText = "";

        const engineTitle = agentMode === "antigravity" ? "Antigravity (agy)" : agentMode === "codex" ? "Codex" : "本机 CLI";
        const userBub = el("div", { class: "msg-bubble", "data-role": "user" });
        userBub.append(el("div", { class: "msg-meta" }, "我 · 刚刚"), el("div", {}, txt));
        const streamBub = el("div", { class: "msg-bubble", "data-role": "assistant" });
        const streamMeta = el("div", { class: "msg-meta" }, `${engineTitle} · 正在本机项目目录执行…`);
        const streamMd = el("div", { class: "ms-preview", style: "border:0;background:transparent;padding:0;font-size:12.8px;" }, "正在启动本地智能体并载入项目上下文与技能 ▍");
        streamBub.append(streamMeta, streamMd);
        body.append(userBub, streamBub);
        body.scrollTop = body.scrollHeight;

        const fullPrompt = `${sysPrompt}\n\n【用户请求】\n${txt}`;
        const onDelta = (_delta: string, full: string) => {
          renderSafeMarkdown(streamMd, `${full} ▍`);
          body.scrollTop = body.scrollHeight;
        };

        const res =
          agentMode === "antigravity" && typeof plugin.workers.runAntigravity === "function"
            ? await plugin.workers.runAntigravity(fullPrompt, proj.id, { userPrompt: txt, agyMode: agyModeSel, onStreamDelta: onDelta })
            : agentMode === "codex" && typeof plugin.workers.runCodex === "function"
              ? await plugin.workers.runCodex(fullPrompt, proj.id, { userPrompt: txt, codexSandbox: codexSandboxSel, onStreamDelta: onDelta })
              : await plugin.workers.runCliAgent(fullPrompt, proj.id, { engine: agentMode === "cli" ? "auto" : agentMode, userPrompt: txt, onStreamDelta: onDelta });

        const headerBadge = mountedExternalSkills.size
          ? `> **${engineTitle} 直连完成**（${res.durationMs || 0} ms · 已挂载软件技能：${[...mountedExternalSkills.values()].map((s) => `\`${s.name}\``).join("、")}）\n\n`
          : "";
        const out = res.exitCode === 0
          ? headerBadge + (res.stdout.trim() || `${engineTitle} 已执行完毕（无输出）。`)
          : `${engineTitle} 执行失败（退出码 ${res.exitCode}）：\n${res.stderr || res.stdout}`;
        await plugin.store.appendBranchMessage(proj.id, activeBr.id, "assistant", out, st.papers.map((p) => p.key));
        await st.reload();
        return;
      }

      // API mode with real workspace tools!
      if (!plugin?.native?.getSettings?.()?.aiEnabled) {
        st.showError("AI API 模式尚未在设置中开启，可前往「设置与工具 → 插件首选项」填写 API，或切换「本机 CLI 智能体 / 离线指令」模式。");
        return;
      }
      await plugin.store.appendBranchMessage(proj.id, activeBr.id, "user", txt, st.papers.map((p) => p.key));
      ta.value = "";
      draftComposerText = "";

      // Append live user bubble + live SSE streaming assistant bubble immediately for 60fps feedback!
      const userBub = el("div", { class: "msg-bubble", "data-role": "user" });
      userBub.append(el("div", { class: "msg-meta" }, "我 · 刚刚"), el("div", {}, txt));
      const streamBub = el("div", { class: "msg-bubble", "data-role": "assistant" });
      const streamMeta = el("div", { class: "msg-meta" }, "智能体 · 正在流式推理…");
      const streamMd = el("div", { class: "ms-preview", style: "border:0;background:transparent;padding:0;font-size:12.8px;" }, "▍");
      streamBub.append(streamMeta, streamMd);
      body.append(userBub, streamBub);
      body.scrollTop = body.scrollHeight;

      const history = activeBr.messages.slice(-8).map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      }));
      const { defs, execute } = buildWorkspaceTools(proj, st);
      let reply = "";
      const onDelta = (_delta: string, full: string) => {
        renderSafeMarkdown(streamMd, `${full} ▍`);
        body.scrollTop = body.scrollHeight;
      };
      if (typeof plugin.native.callAiWithTools === "function") {
        const res = await plugin.native.callAiWithTools(
          [{ role: "system", content: sysPrompt }, ...history, { role: "user", content: txt }],
          defs,
          execute,
          5,
          onDelta,
        );
        const traceBlock = res.traces?.length
          ? res.traces.map((t: any) => `> **工具调用 \`${t.name}\`**（${t.ok ? "成功" : "失败"}）：\`${t.result.slice(0, 140)}\``).join("\n") + "\n\n"
          : "";
        reply = traceBlock + res.reply;
      } else {
        reply = await plugin.native.callAi([{ role: "system", content: sysPrompt }, ...history, { role: "user", content: txt }], onDelta);
      }
      await plugin.store.appendBranchMessage(proj.id, activeBr.id, "assistant", reply, st.papers.map((p) => p.key));
      await st.reload();
    } catch (err) {
      st.showError(`智能体执行失败：${err}`);
    } finally {
      bSend.disabled = false;
      bStop.hidden = true;
    }
  };

  bSend.addEventListener("click", () => void executeSend());
  ta.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") { ev.preventDefault(); void executeSend(); }
  });

  btns.append(bCite, bExportNote, bNote, bStop, bSend);
  foot.append(statusSpan, btns);
  card.append(acPop, ta, foot);
  compWrap.appendChild(card);
  drawerEl.appendChild(compWrap);
}
