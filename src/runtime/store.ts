import { ADDON_VERSION } from "../constants";
import {
  addDocxComment,
  applyDocxRevisionDecision,
  BRANCH_LIMITS,
  BranchHandoff,
  BranchMessage,
  BranchStatus,
  buildEvidenceManifest,
  createDocxFromMarkdown,
  createParentContextSnapshot,
  createSampleTrackedDocx,
  DOCX_LIMITS,
  DocxInspection,
  evaluateHandoffStaleness,
  EvidenceManifestFile,
  getBranchAncestors,
  getBranchDepth,
  HandoffDecision,
  HandoffFileCheck,
  HandoffFileRef,
  inspectDocx,
  mergeTextThreeWay,
  sha256Hex,
  StudyBranch,
  validateProjectRelativePath,
  writeZip,
} from "../core/index";

declare const Zotero: any;
declare const IOUtils: any;
declare const PathUtils: any;

export interface ResearchClip {
  id: string;
  itemKey: string;
  citationKey: string;
  itemTitle: string;
  attachmentKey: string;
  annotationKey: string;
  pageLabel: string;
  color: string;
  type: string;
  text: string;
  comment: string;
  createdAt: string;
}

export interface MediaAnnotationReply {
  id: string;
  author: string;
  text: string;
  createdAt: string;
}

export interface MediaAnnotation {
  id: string;
  filePath: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  comment: string;
  status: "open" | "accepted" | "resolved";
  replies: MediaAnnotationReply[];
  createdAt: string;
}

export interface AttachedSource {
  id: string;
  name: string;
  root: string;
}

export interface DocumentRevision {
  id: string;
  author: "user" | "agent" | "disk";
  summary: string;
  content: string;
  sha256: string;
  createdAt: string;
}

export interface DocxVersionEntry {
  id: string;
  digest: string;
  bytes: number;
  author: string;
  summary: string;
  snapshotFile: string;
  createdAt: string;
}

export interface ManuscriptState {
  title: string;
  content: string;
  citationStyle: string;
  /** Optional relative path (e.g. "manuscript.md" or "@src/paper.docx") tracked on disk. */
  trackedPath: string | null;
  lastDiskMtime: number | null;
  lastDiskBytes: number;
  lastBaseContent: string;
  status: "builtin" | "available" | "missing";
  updatedAt: string;
}

export interface TimelineEvent {
  id: string;
  kind: "project" | "paper" | "branch" | "handoff" | "file" | "docx" | "run" | "clip" | "skill" | "export";
  title: string;
  detail?: string;
  createdAt: string;
}

export interface TaskItem {
  id: string;
  title: string;
  owner: "human" | "agent";
  status: "todo" | "doing" | "done" | "blocked";
  branchId?: string;
  note?: string;
  updatedAt: string;
}

export interface AnswerCard {
  id: string;
  question: string;
  answer: string;
  citations: string[];
  branchId?: string;
  status: "draft" | "verified";
  updatedAt: string;
}

export interface SkillRevision {
  id: string;
  author: string;
  reason: string;
  evidence: string;
  content: string;
  createdAt: string;
}

export interface SkillEntry {
  id: string;
  name: string;
  description: string;
  content: string;
  enabled: boolean;
  reviewStatus: "draft" | "approved" | "needs_revision";
  history: SkillRevision[];
  updatedAt: string;
}

export interface NotebookCell {
  id: string;
  title: string;
  lang: "js" | "r" | "python";
  code: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  plots: string[];
  outputFiles?: string[];
  variables: Record<string, string>;
  updatedAt: string;
}

export interface RunRecord {
  id: string;
  kind: "js" | "r" | "python" | "console";
  codeOrCmd: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  plots: string[];
  outputFiles?: string[];
  variables?: Record<string, string>;
  createdAt: string;
}

export interface ProjectFileEntry {
  path: string;
  name: string;
  ext: string;
  kind: "markdown" | "code" | "table" | "docx" | "image" | "pdf" | "text" | "other";
  bytes: number;
  mtime: number;
  sourceId?: string;
}

export interface ResearchProject {
  id: string;
  name: string;
  description: string;
  researchQuestion: string;
  falsifier: string;
  /** Optional external project root folder; if empty, uses managed Zotero data dir. */
  folderPath: string;
  sources: AttachedSource[];
  itemKeys: string[];
  collectionKeys: string[];
  /** Auto-mirrored Zotero collection key directly under the Rho-research root collection. */
  zoteroCollectionKey?: string | null;
  branches: StudyBranch[];
  clips: ResearchClip[];
  mediaAnnotations: MediaAnnotation[];
  manuscript: ManuscriptState;
  projectNotes: string;
  syncedNoteKey?: string | null;
  syncedManuscriptNoteKey?: string | null;
  documentHistory: Record<string, DocumentRevision[]>;
  docxHistory: Record<string, DocxVersionEntry[]>;
  matrixColumns: string[];
  matrixCells: Record<string, Record<string, string>>;
  timeline: TimelineEvent[];
  tasks: TaskItem[];
  answers: AnswerCard[];
  skills: SkillEntry[];
  runs: RunRecord[];
  notebookCells: NotebookCell[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceData {
  schemaVersion: 2;
  activeProjectId: string | null;
  projects: ResearchProject[];
}

export const DEFAULT_MATRIX_COLUMNS = [
  "研究设计",
  "样本量",
  "干预/暴露",
  "主要结局",
  "局限性",
];

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function nowISO(): string {
  return new Date().toISOString();
}

function getBaseDir(): string {
  const dataDir = String(Zotero.DataDirectory?.dir || "");
  if (!dataDir) throw new Error("Zotero 数据目录不可用。");
  return PathUtils.join(dataDir, "rho-research");
}

function getStorePath(): string {
  return PathUtils.join(getBaseDir(), "workspace.json");
}

export function getManagedProjectDir(projectId: string): string {
  return PathUtils.join(getBaseDir(), "projects", projectId);
}

export function getEffectiveProjectRoot(proj: ResearchProject): string {
  return proj.folderPath?.trim() ? proj.folderPath.trim() : getManagedProjectDir(proj.id);
}

function createDefaultSkills(): SkillEntry[] {
  const ts = nowISO();
  return [
    {
      id: uid("sk"),
      name: "循证批判性审阅",
      description: "核查研究设计、偏倚风险、时间零点（Time-Zero）、混杂控制与可证伪性。",
      content:
        "# 循证批判性审阅技能\n\n- 逐项核查研究人群、干预/暴露、对照、结局指标与时间零点（Time-Zero）。\n- 严格区分主要终点与探索性亚组发现。\n- 标记缺失分母、永生时间偏倚或未经核实的引用。\n",
      enabled: true,
      reviewStatus: "approved",
      history: [
        {
          id: uid("skv"),
          author: "系统",
          reason: "内置默认方法学审阅技能",
          evidence: "开箱即用预设",
          content:
            "# 循证批判性审阅技能\n\n- 逐项核查研究人群、干预/暴露、对照、结局指标与时间零点（Time-Zero）。\n- 严格区分主要终点与探索性亚组发现。\n- 标记缺失分母、永生时间偏倚或未经核实的引用。\n",
          createdAt: ts,
        },
      ],
      updatedAt: ts,
    },
    {
      id: uid("sk"),
      name: "证据锚定学术写作",
      description: "要求每句实证陈述都附带关联 Zotero 文献的显式 [@citeKey] 引用锚点。",
      content:
        "# 证据锚定学术写作技能\n\n- 每一条量化结论必须绑定关联文献中的显式 [@citationKey] 引用键。\n- 严禁杜撰统计量、置信区间或 p 值。\n- 证据存在冲突或不完整时必须如实说明局限性。\n",
      enabled: true,
      reviewStatus: "approved",
      history: [],
      updatedAt: ts,
    },
  ];
}

function createDefaultNotebookCells(): NotebookCell[] {
  const ts = nowISO();
  return [
    {
      id: uid("cell"),
      title: "1. 零依赖内置 JS 统计检验（立即可运行）",
      lang: "js",
      code: `// 零依赖内置 JS 统计引擎（支持 parseCSV / profile / cor / ttest / mannWhitneyU / linearRegression / writeFile）\nprint("已关联 Zotero 文献数：", papers.length, "· 项目文件数：", files.length);\ntry {\n  const tbl = parseCSV(await readFile("data/sample_cohort_v2.csv"));\n  const ctrl = tbl.rows.filter(r => r[1] === "对照").map(r => Number(r[5]) - Number(r[6]));\n  const trt  = tbl.rows.filter(r => r[1] === "干预").map(r => Number(r[5]) - Number(r[6]));\n  const tt = ttest(trt, ctrl);\n  const mw = mannWhitneyU(trt, ctrl);\n  setVar("cohort_n", tbl.rows.length);\n  setVar("welch_t", tt.t);\n  setVar("welch_p", tt.pApprox);\n  print("Welch t 检验（24h 乳酸下降）：", tt);\n  print("Mann-Whitney U 检验：", mw);\n} catch (e) { print("提示：可先点击「加载完整示例包」再运行：", e.message); }`,
      stdout: "",
      stderr: "",
      exitCode: null,
      durationMs: 0,
      plots: [],
      variables: {},
      updatedAt: ts,
    },
    {
      id: uid("cell"),
      title: "2. 本机 R 队列统计与自动绘图（自动探测 Rscript）",
      lang: "r",
      code: `df <- read.csv("data/sample_cohort_v2.csv", stringsAsFactors = FALSE)\ndf$lac_drop <- df$lactate_0h - df$lactate_24h\nprint(aggregate(lac_drop ~ group, data = df, FUN = mean))\nprint(t.test(lac_drop ~ group, data = df))\nboxplot(lac_drop ~ group, data = df, col = c("#e2e3eb", "#eae8fc"), main = "24h Lactate Drop by Group", ylab = "Lactate Drop (mmol/L)")`,
      stdout: "",
      stderr: "",
      exitCode: null,
      durationMs: 0,
      plots: [],
      variables: {},
      updatedAt: ts,
    },
    {
      id: uid("cell"),
      title: "3. 本机 Python 亚组核查（自动探测 Python / Conda）",
      lang: "python",
      code: `import csv\nfrom statistics import mean\nwith open("data/sample_cohort_v2.csv", encoding="utf-8") as f:\n    rows = list(csv.DictReader(f))\nfor g in ("对照", "干预"):\n    sub = [r for r in rows if r["group"] == g]\n    drops = [float(r["lactate_0h"]) - float(r["lactate_24h"]) for r in sub]\n    print(f"{g}: n={len(sub)}, 乳酸下降均值={mean(drops):.2f}, 28天死亡={sum(int(r['mortality_28d']) for r in sub)}")`,
      stdout: "",
      stderr: "",
      exitCode: null,
      durationMs: 0,
      plots: [],
      variables: {},
      updatedAt: ts,
    },
  ];
}

function createEmptyProject(name: string, description = "", folderPath = ""): ResearchProject {
  const ts = nowISO();
  const rootBranch: StudyBranch = {
    id: uid("br"),
    parentId: null,
    sourceMessageId: null,
    title: "主研究线程",
    goal: "明确可证伪研究问题，审阅关联文献，并协调子分支探索。",
    status: "active",
    summary: "",
    handoffNote: "",
    snapshots: [],
    activeSnapshotId: null,
    handoffs: [],
    messages: [],
    createdAt: ts,
    updatedAt: ts,
  };
  return {
    id: uid("proj"),
    name: name.trim() || "未命名研究项目",
    description,
    researchQuestion: "",
    falsifier: "",
    folderPath: folderPath.trim(),
    sources: [],
    itemKeys: [],
    collectionKeys: [],
    zoteroCollectionKey: null,
    branches: [rootBranch],
    clips: [],
    mediaAnnotations: [],
    manuscript: {
      title: name.trim() || "研究文稿草稿",
      content: `# ${name.trim() || "研究文稿草稿"}\n\n## 研究背景\n\n\n## 研究方法\n\n\n## 研究结果\n\n\n## 讨论\n\n`,
      citationStyle: "http://www.zotero.org/styles/apa",
      trackedPath: null,
      lastDiskMtime: null,
      lastDiskBytes: 0,
      lastBaseContent: "",
      status: "builtin",
      updatedAt: ts,
    },
    projectNotes: `# ${name.trim() || "研究项目"} 笔记\n\n## 核心问题\n\n待补充核心研究问题。\n\n## 关键发现\n\n- 待记录经过核实的证据发现。\n\n## 待办事项\n\n- [ ] 明确可证伪研究问题与判据\n- [ ] 导入核心 Zotero 文献并整理对比矩阵\n`,
    syncedNoteKey: null,
    syncedManuscriptNoteKey: null,
    documentHistory: {},
    docxHistory: {},
    matrixColumns: [...DEFAULT_MATRIX_COLUMNS],
    matrixCells: {},
    timeline: [
      { id: uid("tl"), kind: "project", title: `创建项目「${name.trim() || "未命名研究项目"}」`, createdAt: ts },
    ],
    tasks: [
      { id: uid("tk"), title: "明确可证伪研究问题与判据", owner: "human", status: "todo", updatedAt: ts },
      { id: uid("tk"), title: "导入核心 Zotero 文献并整理对比矩阵", owner: "human", status: "todo", updatedAt: ts },
    ],
    answers: [],
    skills: createDefaultSkills(),
    runs: [],
    notebookCells: createDefaultNotebookCells(),
    createdAt: ts,
    updatedAt: ts,
  };
}

function normalizeProject(raw: any): ResearchProject {
  const rawName =
    raw?.name === "My First Research Project" ? "我的第一个研究项目" : raw?.name || "未命名研究项目";
  const rawDesc =
    raw?.description === "Zero-dependency native Zotero research workspace."
      ? "零依赖纯原生 Zotero 研究工作台（含完整示例文件包）。"
      : raw?.description || "";
  const base = createEmptyProject(rawName, rawDesc, raw?.folderPath || "");
  const branches: StudyBranch[] = Array.isArray(raw?.branches) && raw.branches.length
    ? raw.branches.map((b: any) => ({
        ...b,
        title: b.title === "Main Research Thread" ? "主研究线程" : b.title,
        goal:
          b.goal === "Clarify falsifiable research question, review linked papers, and coordinate child branches."
            ? "明确可证伪研究问题，审阅关联文献，并协调子分支探索。"
            : b.goal,
        snapshots: Array.isArray(b.snapshots) ? b.snapshots : [],
        handoffs: Array.isArray(b.handoffs) ? b.handoffs : [],
        messages: Array.isArray(b.messages) ? b.messages : [],
        zoteroCollectionKey: b.zoteroCollectionKey ? String(b.zoteroCollectionKey) : null,
        itemKeys: Array.isArray(b.itemKeys) ? b.itemKeys : [],
      }))
    : base.branches;

  return {
    ...base,
    ...raw,
    name: rawName,
    description: rawDesc,
    sources: Array.isArray(raw?.sources) ? raw.sources : [],
    itemKeys: Array.isArray(raw?.itemKeys) ? raw.itemKeys : [],
    collectionKeys: Array.isArray(raw?.collectionKeys) ? raw.collectionKeys : [],
    zoteroCollectionKey: raw?.zoteroCollectionKey ? String(raw.zoteroCollectionKey) : null,
    branches,
    clips: Array.isArray(raw?.clips) ? raw.clips : [],
    mediaAnnotations: Array.isArray(raw?.mediaAnnotations) ? raw.mediaAnnotations : [],
    manuscript: { ...base.manuscript, ...(raw?.manuscript || {}) },
    projectNotes: typeof raw?.projectNotes === "string" ? raw.projectNotes : base.projectNotes,
    syncedNoteKey: raw?.syncedNoteKey ? String(raw.syncedNoteKey) : null,
    syncedManuscriptNoteKey: raw?.syncedManuscriptNoteKey ? String(raw.syncedManuscriptNoteKey) : null,
    documentHistory: raw?.documentHistory && typeof raw.documentHistory === "object" ? raw.documentHistory : {},
    docxHistory: raw?.docxHistory && typeof raw.docxHistory === "object" ? raw.docxHistory : {},
    matrixColumns: Array.isArray(raw?.matrixColumns) && raw.matrixColumns.length ? raw.matrixColumns : base.matrixColumns,
    matrixCells: raw?.matrixCells && typeof raw.matrixCells === "object" ? raw.matrixCells : {},
    timeline: Array.isArray(raw?.timeline) ? raw.timeline : base.timeline,
    tasks: Array.isArray(raw?.tasks) ? raw.tasks : base.tasks,
    answers: Array.isArray(raw?.answers) ? raw.answers : [],
    skills: Array.isArray(raw?.skills) && raw.skills.length ? raw.skills : base.skills,
    runs: Array.isArray(raw?.runs) ? raw.runs : [],
    notebookCells: Array.isArray(raw?.notebookCells) && raw.notebookCells.length ? raw.notebookCells : base.notebookCells,
  };
}

let cache: WorkspaceData | null = null;
let loadPromise: Promise<WorkspaceData> | null = null;
const subscribers = new Set<(data: WorkspaceData) => void>();
let collectionTreeSyncHook: ((projectId?: string) => void | Promise<any>) | null = null;

export function registerCollectionTreeSyncHook(fn: ((projectId?: string) => void | Promise<any>) | null): void {
  collectionTreeSyncHook = fn;
}

function triggerCollectionSync(projectId?: string): void {
  if (!collectionTreeSyncHook) return;
  try {
    const res = collectionTreeSyncHook(projectId);
    if (res && typeof (res as Promise<any>).catch === "function") {
      void (res as Promise<any>).catch(() => {});
    }
  } catch {
    // ignore
  }
}

function notify(): void {
  if (!cache) return;
  for (const fn of subscribers) {
    try {
      fn(cache);
    } catch {
      // ignore
    }
  }
}

export function subscribeWorkspace(fn: (data: WorkspaceData) => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

/** Soft-notifies workspace subscribers when Zotero items/annotations/collections change externally. */
export function notifyExternalZoteroChange(): void {
  notify();
}

export async function setProjectSyncedNoteKey(
  projectId: string,
  kind: "notes" | "manuscript",
  noteKey: string,
  updated = false,
): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  if (kind === "manuscript") proj.syncedManuscriptNoteKey = noteKey;
  else proj.syncedNoteKey = noteKey;
  recordTimeline(
    proj,
    "export",
    `${updated ? "双向更新" : "新建同步"} Zotero 独立笔记（${kind === "manuscript" ? "终稿文稿" : "项目笔记"} · ${noteKey}）`,
  );
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

function recordTimeline(proj: ResearchProject, kind: TimelineEvent["kind"], title: string, detail?: string): void {
  proj.timeline.unshift({ id: uid("tl"), kind, title, detail, createdAt: nowISO() });
  if (proj.timeline.length > 200) proj.timeline.length = 200;
}

async function persist(data: WorkspaceData): Promise<void> {
  const filePath = getStorePath();
  const payload = JSON.stringify(data, null, 2);
  await IOUtils.makeDirectory(PathUtils.parent(filePath), { ignoreExisting: true, createAncestors: true });
  const tmpPath = `${filePath}.${Date.now()}.tmp`;
  try {
    await IOUtils.writeUTF8(tmpPath, payload);
    try {
      await IOUtils.move(tmpPath, filePath);
    } catch {
      await IOUtils.writeUTF8(filePath, payload);
      try {
        await IOUtils.remove(tmpPath, { ignoreAbsent: true });
      } catch {
        // ignore
      }
    }
  } catch (err) {
    try {
      await IOUtils.writeUTF8(filePath, payload);
    } catch {
      throw err;
    }
  }
}

export async function loadWorkspace(): Promise<WorkspaceData> {
  if (cache && !loadPromise) return cache;
  if (loadPromise) return loadPromise;
  loadPromise = (async (): Promise<WorkspaceData> => {
    try {
      const filePath = getStorePath();
      if (await IOUtils.exists(filePath)) {
        const raw = JSON.parse(await IOUtils.readUTF8(filePath));
        if (raw && Array.isArray(raw.projects) && raw.projects.length) {
          const projects = raw.projects.map(normalizeProject);
          cache = {
            schemaVersion: 2,
            activeProjectId: projects.some((p: ResearchProject) => p.id === raw.activeProjectId)
              ? raw.activeProjectId
              : projects[0].id,
            projects,
          };
          return cache;
        }
      }
    } catch (err) {
      Zotero.debug(`Zotero-Rho-research store recovery: ${err}`);
    }
    const seed = createEmptyProject("我的第一个研究项目", "零依赖纯原生 Zotero 研究工作台（含完整示例文件包）。");
    cache = { schemaVersion: 2, activeProjectId: seed.id, projects: [seed] };
    try {
      await persist(cache);
      await populateSampleResearchPackForProject(seed, false);
    } catch {
      // keep in memory if disk unavailable
    }
    return cache;
  })();
  try {
    return await loadPromise;
  } finally {
    loadPromise = null;
  }
}

export async function saveWorkspace(): Promise<void> {
  if (!cache) return;
  await persist(cache);
  notify();
}

export async function saveWorkspaceSilent(): Promise<void> {
  if (!cache) return;
  await persist(cache);
}

export async function getActiveProject(): Promise<ResearchProject> {
  const ws = await loadWorkspace();
  return ws.projects.find((p) => p.id === ws.activeProjectId) || ws.projects[0];
}

export async function setActiveProject(projectId: string): Promise<ResearchProject> {
  const ws = await loadWorkspace();
  const found = ws.projects.find((p) => p.id === projectId);
  if (!found) throw new Error("未找到指定项目");
  ws.activeProjectId = found.id;
  await saveWorkspace();
  return found;
}

export async function createProject(
  name: string,
  description = "",
  initialItemKeys: string[] = [],
  folderPath = "",
  withSamples = false,
): Promise<ResearchProject> {
  const ws = await loadWorkspace();
  const proj = createEmptyProject(name, description, folderPath);
  proj.itemKeys = [...new Set(initialItemKeys.filter(Boolean))];
  ws.projects.push(proj);
  ws.activeProjectId = proj.id;
  await ensureProjectSeedFiles(proj);
  await saveWorkspace();
  if (withSamples) {
    try {
      await populateSampleResearchPack(proj.id, false);
    } catch {
      // ignore if folder is read-only
    }
  }
  triggerCollectionSync(proj.id);
  return proj;
}

async function ensureProjectSeedFiles(proj: ResearchProject): Promise<void> {
  try {
    const root = getEffectiveProjectRoot(proj);
    await IOUtils.makeDirectory(root, { ignoreExisting: true, createAncestors: true });
    const notesPath = PathUtils.join(root, "project-notes.md");
    if (!(await IOUtils.exists(notesPath))) {
      await IOUtils.writeUTF8(notesPath, proj.projectNotes);
    }
    const msPath = PathUtils.join(root, "manuscript.md");
    if (!(await IOUtils.exists(msPath))) {
      await IOUtils.writeUTF8(msPath, proj.manuscript.content);
    }
  } catch {
    // ignore seed write error on read-only folder
  }
}

export const SAMPLE_SKILL_TEMPLATES: Array<{ name: string; description: string; content: string }> = [
  {
    name: "系统综述数据提取",
    description: "按 PRISMA/Cochrane 规范抽取样本量、干预、对照、结局与偏倚风险。",
    content: "# 系统综述数据提取\n\n- 核查研究唯一标识（作者、年份、DOI、PMID）及重复队列风险。\n- 统一抽取 PICO 要素、随访时长、主要结局与效应量（OR/HR/RR/MD + 95% CI）。\n- 标明缺失值与无法判断条目，严禁主观插补。\n",
  },
  {
    name: "医学 RCT 方法学审阅",
    description: "核查随机化、分配隐藏、盲法、ITT 分析及次要终点多重比较校正。",
    content: "# 医学 RCT 方法学审阅\n\n- 检查随机序列生成与分配隐藏细节。\n- 核对试验注册号（ClinicalTrials.gov）与实际主要终点一致性。\n- 区分意向性治疗（ITT）与符合方案（PP）分析结果。\n",
  },
  {
    name: "STROBE/SAMPL 统计规范",
    description: "核查观察性研究与临床统计报告完整性、置信区间与效应量。",
    content: "# STROBE/SAMPL 统计规范\n\n- 连续变量说明正态性及均值±SD 或中位数（IQR）选择依据。\n- 报告精确 p 值、95% CI、检验方法与自由度。\n- 说明混杂协变量选择逻辑与缺失值处理策略。\n",
  },
  {
    name: "学术中文与英文润色",
    description: "克制、精准、去模板化 AI 腔调，保留原有统计数值与引用编号。",
    content: "# 学术润色规范\n\n- 保留所有数字、百分比、p 值、表格数值与 [@citeKey] 引用键不变。\n- 去除夸张措辞与空泛连接词，改为严谨循证陈述。\n- 明确区分观察性相关与因果推断。\n",
  },
  {
    name: "DOCX 审阅与修订核验",
    description: "逐项核查 Word 修订痕迹、批注回应及图表文一致性。",
    content: "# DOCX 审阅与修订核验\n\n- 接受/拒绝每处 <w:ins> 与 <w:del> 前检查上下文语法及数值一致性。\n- 核对正文引用的样本量是否与表 1 和 CSV 源数据一致。\n- 修改前确保已存档 SHA-256 版本快照。\n",
  },
];

/** Write a rich, self-contained Chinese sample research pack (safe: never overwrites existing user files unless overwrite=true). */
export async function populateSampleResearchPack(
  projectId: string,
  overwrite = false,
): Promise<{ created: string[]; skipped: string[] }> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("未找到指定项目");
  return populateSampleResearchPackForProject(proj, overwrite);
}

async function populateSampleResearchPackForProject(
  proj: ResearchProject,
  overwrite = false,
): Promise<{ created: string[]; skipped: string[] }> {

  const root = getEffectiveProjectRoot(proj);
  const created: string[] = [];
  const skipped: string[] = [];

  const writeTextIfNeeded = async (rel: string, content: string) => {
    const { fullPath } = resolveConfinedPath(proj, rel);
    await IOUtils.makeDirectory(PathUtils.parent(fullPath), { ignoreExisting: true, createAncestors: true });
    if (!overwrite && (await IOUtils.exists(fullPath))) {
      skipped.push(rel);
      return;
    }
    await IOUtils.writeUTF8(fullPath, content);
    created.push(rel);
  };

  const writeBinIfNeeded = async (rel: string, bytes: Uint8Array) => {
    const { fullPath } = resolveConfinedPath(proj, rel);
    await IOUtils.makeDirectory(PathUtils.parent(fullPath), { ignoreExisting: true, createAncestors: true });
    if (!overwrite && (await IOUtils.exists(fullPath))) {
      skipped.push(rel);
      return;
    }
    await IOUtils.write(fullPath, bytes);
    created.push(rel);
  };

  const csvV1 = [
    "patient_id,group,age,sex,sofa_score,lactate_0h,lactate_24h,los_days,mortality_28d",
    "P001,对照,64,男,8,4.2,3.6,12,0",
    "P002,对照,71,女,10,5.5,5.1,16,1",
    "P003,对照,58,男,6,3.1,2.8,9,0",
    "P004,对照,69,男,9,4.9,4.7,14,1",
    "P005,对照,62,女,7,3.8,3.2,11,0",
    "P006,对照,75,男,11,6.0,5.8,19,1",
    "P007,对照,60,女,7,3.4,3.0,10,0",
    "P008,对照,66,男,8,4.1,3.5,13,0",
    "P009,干预,61,男,8,4.4,2.3,8,0",
    "P010,干预,68,女,9,5.2,2.7,11,0",
    "P011,干预,57,男,6,3.3,1.8,7,0",
    "P012,干预,73,男,10,5.7,3.4,13,1",
    "P013,干预,59,女,7,3.6,2.0,8,0",
    "P014,干预,65,男,8,4.3,2.4,9,0",
    "P015,干预,63,女,7,3.9,2.1,9,0",
    "P016,干预,70,男,9,4.8,2.6,10,0",
  ].join("\n") + "\n";

  const csvV2 = [
    "patient_id,group,age,sex,sofa_score,lactate_0h,lactate_24h,los_days,mortality_28d",
    "P001,对照,64,男,8,4.2,3.5,12,0",
    "P002,对照,71,女,10,5.5,5.2,16,1",
    "P003,对照,58,男,6,3.1,2.8,9,0",
    "P004,对照,69,男,9,4.9,4.7,14,1",
    "P005,对照,62,女,7,3.8,3.2,11,0",
    "P006,对照,75,男,11,6.0,5.8,19,1",
    "P007,对照,60,女,7,3.4,3.0,10,0",
    "P008,对照,66,男,8,4.1,3.5,13,0",
    "P009,干预,61,男,8,4.4,2.1,8,0",
    "P010,干预,68,女,9,5.2,2.5,11,0",
    "P011,干预,57,男,6,3.3,1.7,7,0",
    "P012,干预,73,男,10,5.7,3.4,13,1",
    "P013,干预,59,女,7,3.6,1.9,8,0",
    "P014,干预,65,男,8,4.3,2.3,9,0",
    "P015,干预,63,女,7,3.9,2.1,9,0",
    "P016,干预,70,男,9,4.8,2.6,10,0",
    "P017,对照,67,女,9,4.7,4.2,15,0",
    "P018,对照,72,男,10,5.1,4.8,17,0",
    "P019,干预,64,女,8,4.5,2.2,9,0",
    "P020,干预,66,男,8,4.6,2.4,10,0",
  ].join("\n") + "\n";

  const rScript = `# 01_eda_stats.R — 脓毒症队列基线与乳酸清除分析示例
df <- read.csv("data/sample_cohort_v2.csv", stringsAsFactors = FALSE)
df$lac_drop <- df$lactate_0h - df$lactate_24h
print(table(df$group, df$mortality_28d))
print(aggregate(cbind(age, sofa_score, lac_drop, los_days) ~ group, data = df, FUN = mean))
t_res <- t.test(lac_drop ~ group, data = df, var.equal = FALSE)
print(t_res)
`;

  const pyScript = `# 02_subgroup.py — 亚组敏感性分析示例
import csv
from statistics import mean

with open("data/sample_cohort_v2.csv", encoding="utf-8") as f:
    rows = list(csv.DictReader(f))

for grp in ("对照", "干预"):
    sub = [r for r in rows if r["group"] == grp]
    drops = [float(r["lactate_0h"]) - float(r["lactate_24h"]) for r in sub]
    mort = sum(int(r["mortality_28d"]) for r in sub)
    print(f"{grp}: n={len(sub)}, 乳酸下降均值={mean(drops):.2f}, 28天死亡={mort}")
`;

  const jsDemo = `// 零依赖内置 JS 统计 Notebook 示例（无需安装 R/Python）
const raw = await readFile("data/sample_cohort_v2.csv");
const tbl = parseCSV(raw);
print("样本行数：", tbl.rows.length, "列名：", tbl.headers.join(", "));
const prof = profile(tbl);
print("列统计画像：", prof);
const ctrl = tbl.rows.filter(r => r[1] === "对照").map(r => Number(r[5]) - Number(r[6]));
const trt  = tbl.rows.filter(r => r[1] === "干预").map(r => Number(r[5]) - Number(r[6]));
const res = ttest(trt, ctrl);
setVar("n_total", tbl.rows.length);
setVar("welch_t", res.t);
setVar("welch_p", res.pValue);
print("干预组 vs 对照组 24h 乳酸下降 Welch t 检验：", res);
print("相关性矩阵：", cor(tbl));
`;

  const svgPathway = `<svg xmlns="http://www.w3.org/2000/svg" width="680" height="360" viewBox="0 0 680 360">
  <rect width="680" height="360" fill="#fafbfc" stroke="#e2e3eb"/>
  <text x="340" y="34" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="16" font-weight="700" fill="#20212b">图 1 · 临床证据研究工作流示例（可点击框选区域批注）</text>
  <rect x="44" y="64" width="176" height="72" rx="10" fill="#eae8fc" stroke="#5046c8" stroke-width="1.6"/>
  <text x="132" y="95" text-anchor="middle" font-size="13" font-weight="600" fill="#20212b">1. 纳排标准与队列</text>
  <text x="132" y="117" text-anchor="middle" font-size="11.5" fill="#505260">N = 20（对照 10 / 干预 10）</text>
  <line x1="220" y1="100" x2="252" y2="100" stroke="#5046c8" stroke-width="2"/>
  <rect x="252" y="64" width="176" height="72" rx="10" fill="#e6f4ee" stroke="#168361" stroke-width="1.6"/>
  <text x="340" y="95" text-anchor="middle" font-size="13" font-weight="600" fill="#146a4f">2. 乳酸动态监测</text>
  <text x="340" y="117" text-anchor="middle" font-size="11.5" fill="#505260">0h 基线 → 24h 清除率</text>
  <line x1="428" y1="100" x2="460" y2="100" stroke="#168361" stroke-width="2"/>
  <rect x="460" y="64" width="176" height="72" rx="10" fill="#fff5e3" stroke="#a96210" stroke-width="1.6"/>
  <text x="548" y="95" text-anchor="middle" font-size="13" font-weight="600" fill="#7b480c">3. 结局评估与核验</text>
  <text x="548" y="117" text-anchor="middle" font-size="11.5" fill="#505260">28 天死亡率 / 住院天数</text>
  <rect x="80" y="188" width="240" height="122" rx="10" fill="#ffffff" stroke="#d8d9e1"/>
  <text x="200" y="216" text-anchor="middle" font-size="13" font-weight="600" fill="#20212b">对照组 (n=10)</text>
  <rect x="128" y="232" width="144" height="22" rx="4" fill="#d8d9e1"/>
  <rect x="128" y="232" width="108" height="22" rx="4" fill="#676a79"/>
  <text x="200" y="274" text-anchor="middle" font-size="12" fill="#505260">28天死亡率 30.0% (3/10)</text>
  <text x="200" y="294" text-anchor="middle" font-size="11" fill="#676a79">点击此区域可添加审阅便签</text>
  <rect x="360" y="188" width="240" height="122" rx="10" fill="#ffffff" stroke="#d8d9e1"/>
  <text x="480" y="216" text-anchor="middle" font-size="13" font-weight="600" fill="#146a4f">干预组 (n=10)</text>
  <rect x="408" y="232" width="144" height="22" rx="4" fill="#e6f4ee"/>
  <rect x="408" y="232" width="38" height="22" rx="4" fill="#168361"/>
  <text x="480" y="274" text-anchor="middle" font-size="12" fill="#146a4f">28天死亡率 10.0% (1/10)</text>
  <text x="480" y="294" text-anchor="middle" font-size="11" fill="#676a79">点击此区域可添加审阅便签</text>
</svg>`;

  const svgOutcome = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 640 320">
  <rect width="640" height="320" fill="#ffffff" stroke="#e2e3eb"/>
  <text x="320" y="34" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="15" font-weight="700" fill="#20212b">图 2 · 0h 与 24h 血乳酸均值对比示例</text>
  <line x1="80" y1="260" x2="580" y2="260" stroke="#c2c4d0" stroke-width="1.5"/>
  <line x1="80" y1="70" x2="80" y2="260" stroke="#c2c4d0" stroke-width="1.5"/>
  <rect x="145" y="96" width="68" height="164" rx="5" fill="#9fa3b2"/><text x="179" y="88" text-anchor="middle" font-size="12" fill="#20212b">4.58</text>
  <rect x="225" y="114" width="68" height="146" rx="5" fill="#5046c8"/><text x="259" y="106" text-anchor="middle" font-size="12" fill="#453aac">4.09</text>
  <text x="219" y="284" text-anchor="middle" font-size="12.5" fill="#505260">对照组 (0h / 24h)</text>
  <rect x="375" y="101" width="68" height="159" rx="5" fill="#9fa3b2"/><text x="409" y="93" text-anchor="middle" font-size="12" fill="#20212b">4.42</text>
  <rect x="455" y="176" width="68" height="84" rx="5" fill="#168361"/><text x="489" y="168" text-anchor="middle" font-size="12" fill="#146a4f">2.31</text>
  <text x="449" y="284" text-anchor="middle" font-size="12.5" fill="#505260">干预组 (0h / 24h)</text>
</svg>`;

  const bibSample = `@article{example2024sepsis,
  author  = {Zhang, Wei and Chen, Lin},
  title   = {Early lactate clearance guided resuscitation in ICU sepsis: a cohort illustration},
  journal = {Journal of Critical Care Illustration},
  year    = {2024},
  volume  = {12},
  pages   = {101--112},
  doi     = {10.1000/jcci.2024.001}
}
`;

  const matrixCsv = `引用键,年份,标题,研究设计,样本量,干预/暴露,主要结局,局限性\n@example2024sepsis,2024,早期乳酸清除导向复苏示范研究,回顾队列,20,目标导向乳酸清除,24h乳酸下降与28天死亡率,示范数据不可用于临床结论\n`;

  const sampleMs = `# 脓毒症早期乳酸清除策略的回顾性队列评估（示范初稿）\n\n## 研究背景\n\n本文件为 Zotero-Rho-research 内置示范研究文稿，展示从 **Zotero 文献检索引用**、**CSV 表格 Diff**、**交互图表选区**、**递归分支审阅** 到 **DOCX 修订与证据包导出** 的全流程。\n\n## 研究方法\n\n数据文件见 \`data/sample_cohort_v1.csv\` 与质控更新版 \`data/sample_cohort_v2.csv\`。可直接在「工作台 → 笔记本与终端」运行 \`analysis/03_builtin_js_demo.js\` 复现统计结果。\n\n## 研究结果\n\n> 示例结论：打开左侧「Zotero 文库」标签页，勾选任意真实 Zotero 文献后点击「插入 CSL 文内引用」或「插入参考文献表」，即可直接写入此处光标位置。\n\n## 讨论\n\n- 可将右侧「项目笔记」与「工作台」并排打开进行写作。\n- 可在「审阅 → DOCX 修订审阅」中打开 \`manuscript/draft_review.docx\` 体验真实 Word 修订痕迹与批注。\n`;

  const sampleNotes = `# ${proj.name} — 示范研究笔记\n\n## 核心问题\n\n评估目标导向乳酸清除方案与 28 天结局的关联（示例数据）。\n\n## 数据与方法\n\n- 基线数据：\`data/sample_cohort_v1.csv\`（16 例）\n- 质控更新版：\`data/sample_cohort_v2.csv\`（20 例，含 4 例新增及若干修订单元格）\n- 修订示范稿：\`manuscript/draft_review.docx\`（含 4 处 Track Changes 与 2 条 Word 批注）\n\n## 关键发现\n\n- 干预组 24h 乳酸下降均值高于对照组（请运行笔记本确认精确 t 值与 p 值）。\n\n## 待办事项\n\n- [x] 加载完整示例研究文件包\n- [ ] 在「Zotero 文库」浏览分类并引用真实文献\n- [ ] 在「数据表格」对比 v1 与 v2 的单元格 Diff\n- [ ] 在「审阅 → DOCX 修订审阅」体验接受/拒绝与批注\n`;

  const sampleHtml = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>示范研究交互报告</title>
<style>body{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;max-width:760px;margin:24px auto;padding:0 18px;color:#20212b;line-height:1.65;}
.card{border:1px solid #e2e3eb;border-radius:10px;padding:14px 18px;margin:12px 0;background:#fafbfc;}
table{border-collapse:collapse;width:100%;font-size:13px;}th,td{border:1px solid #e2e3eb;padding:7px 10px;text-align:left;}th{background:#f4f5f8;}
.badge{display:inline-block;padding:2px 8px;border-radius:999px;background:#e6f4ee;color:#146a4f;font-size:12px;font-weight:600;}</style>
</head>
<body>
  <h2>脓毒症早期乳酸清除策略 · 交互式研究摘要（HTML 实时预览示例）</h2>
  <p><span class="badge">零依赖原生渲染</span> 本文件展示工作台内置 HTML 沙箱实时预览与分栏源码编辑能力。</p>
  <div class="card">
    <strong>核心基线与结局对照（来自 data/sample_cohort_v2.csv）</strong>
    <table style="margin-top:8px;">
      <thead><tr><th>分组</th><th>样本量 (n)</th><th>0h 乳酸均值</th><th>24h 乳酸均值</th><th>28 天死亡率</th></tr></thead>
      <tbody>
        <tr><td>对照组</td><td>10</td><td>4.58 mmol/L</td><td>4.09 mmol/L</td><td>30.0% (3/10)</td></tr>
        <tr><td>干预组</td><td>10</td><td>4.42 mmol/L</td><td>2.31 mmol/L</td><td>10.0% (1/10)</td></tr>
      </tbody>
    </table>
  </div>
</body></html>`;

  await writeTextIfNeeded("data/sample_cohort_v1.csv", csvV1);
  await writeTextIfNeeded("data/sample_cohort_v2.csv", csvV2);
  await writeTextIfNeeded("analysis/01_eda_stats.R", rScript);
  await writeTextIfNeeded("analysis/02_subgroup.py", pyScript);
  await writeTextIfNeeded("analysis/03_builtin_js_demo.js", jsDemo);
  await writeTextIfNeeded("figures/fig1_diagnostic_pathway.svg", svgPathway);
  await writeTextIfNeeded("figures/fig2_outcome_comparison.svg", svgOutcome);
  await writeTextIfNeeded("results/report_preview.html", sampleHtml);
  await writeTextIfNeeded("references.bib", bibSample);
  await writeTextIfNeeded("matrix.csv", matrixCsv);
  await writeTextIfNeeded("manuscript.md", sampleMs);
  await writeTextIfNeeded("project-notes.md", sampleNotes);
  const docxBytes = await createSampleTrackedDocx();
  await writeBinIfNeeded("manuscript/draft_review.docx", docxBytes);

  // Sync structured example metadata only when empty
  if (!proj.researchQuestion) {
    proj.researchQuestion = "（示例）与常规复苏相比，目标导向乳酸清除策略是否显著降低早期乳酸水平并改善 28 天结局？";
  }
  if (!proj.falsifier) {
    proj.falsifier = "（示例）若校正基线 SOFA 评分后组间 24 小时乳酸下降差异 95% CI 跨越 0，则不支持该假设。";
  }
  if (overwrite || !proj.answers.length) {
    proj.answers.unshift({
      id: uid("ans"),
      question: "（示例）干预组与对照组的 24h 乳酸下降是否存在差异？",
      answer: "使用示例文件 `data/sample_cohort_v2.csv`（N=20），请在「工作台 → 笔记本与终端」运行内置零依赖 JS 统计引擎核验精确 Welch t 值与 p 值。",
      citations: [],
      status: "verified",
      updatedAt: nowISO(),
    });
  }
  if (overwrite || !proj.mediaAnnotations.length) {
    proj.mediaAnnotations.push({
      id: uid("ma"),
      filePath: "figures/fig1_diagnostic_pathway.svg",
      x: 12,
      y: 52,
      w: 35,
      h: 34,
      label: "对照组 28 天死亡率核查",
      comment: "请与 data/sample_cohort_v2.csv 中对照组 3/10 死亡病例核对一致。",
      status: "open",
      replies: [{ id: uid("rep"), author: "示范作者", text: "已与 v2 表核对一致，待统计审阅确认。", createdAt: nowISO() }],
      createdAt: nowISO(),
    });
  }
  if (overwrite || proj.branches.length < 2) {
    const rootBr = proj.branches.find((b) => !b.parentId) || proj.branches[0];
    if (rootBr && rootBr.messages.length === 0) {
      rootBr.messages.push(
        { id: uid("msg"), role: "note", content: "已加载示例研究文件包：data/sample_cohort_v1.csv、v2.csv、analysis/*.R|py|js、figures/*.svg、manuscript/draft_review.docx。", itemKeys: [], createdAt: nowISO() },
      );
    }
    if (rootBr && !proj.branches.some((b) => b.parentId === rootBr.id)) {
      const snap = await createParentContextSnapshot({
        id: uid("snap"),
        projectName: proj.name,
        researchQuestion: proj.researchQuestion,
        falsifier: proj.falsifier,
        ancestors: [],
        parentBranch: rootBr,
        sourceMessageId: rootBr.messages[rootBr.messages.length - 1]?.id ?? null,
      });
      const childId = uid("br");
      proj.branches.push({
        id: childId,
        parentId: rootBr.id,
        sourceMessageId: snap.sourceMessageId,
        title: "示例子分支 · v1/v2 数据质控与 Diff",
        goal: "核查 sample_cohort_v1.csv 与 v2.csv 的变更单元格并向父对话交回成果。",
        status: "active",
        summary: "",
        handoffNote: "已完成 v1→v2 差异核查，新增 4 例病例并修订若干 24h 乳酸记录。",
        snapshots: [snap],
        activeSnapshotId: snap.id,
        handoffs: [],
        messages: [{ id: uid("msg"), role: "note", content: "可在「工作台 → 数据表格」选择 v1 与 v2 开启 Diff 对比视图。", itemKeys: [], snapshotId: snap.id, createdAt: nowISO() }],
        createdAt: nowISO(),
        updatedAt: nowISO(),
      });
      rootBr.handoffs.unshift({
        id: uid("ho"),
        fromBranchId: childId,
        fromBranchTitle: "示例子分支 · v1/v2 数据质控与 Diff",
        toBranchId: rootBr.id,
        sourceMessageId: null,
        childMessageCountAtSubmit: 1,
        summary: "已核查 v1→v2 质控修改并准备提交父对话审阅（示例交接）。",
        files: [],
        decision: "pending",
        reviewComment: "",
        submittedAt: nowISO(),
      });
    }
  }
  if (!proj.manuscript.trackedPath) {
    proj.manuscript.trackedPath = "manuscript.md";
    proj.manuscript.status = "available";
    proj.manuscript.content = sampleMs;
    proj.manuscript.lastBaseContent = sampleMs;
  }
  if (!proj.projectNotes || proj.projectNotes.includes("待补充核心研究问题")) {
    proj.projectNotes = sampleNotes;
  }
  for (const sk of proj.skills) {
    const slug = sk.name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-") || sk.id;
    await writeTextIfNeeded(`skills/${slug}/SKILL.md`, sk.content);
  }
  recordTimeline(proj, "file", `加载完整示例研究文件包（新建 ${created.length} 个文件）`, root);
  proj.updatedAt = nowISO();
  await saveWorkspace();
  triggerCollectionSync(proj.id);
  return { created, skipped };
}

export async function updateProjectMeta(
  projectId: string,
  patch: Partial<Pick<ResearchProject, "name" | "description" | "researchQuestion" | "falsifier" | "folderPath" | "projectNotes">>,
): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  const nameChanged = patch.name !== undefined && patch.name.trim() !== proj.name;
  if (patch.name !== undefined) proj.name = patch.name.trim() || proj.name;
  if (patch.description !== undefined) proj.description = patch.description;
  if (patch.researchQuestion !== undefined) proj.researchQuestion = patch.researchQuestion;
  if (patch.falsifier !== undefined) proj.falsifier = patch.falsifier;
  if (patch.folderPath !== undefined) proj.folderPath = patch.folderPath.trim();
  if (patch.projectNotes !== undefined) {
    proj.projectNotes = patch.projectNotes;
    try {
      const root = getEffectiveProjectRoot(proj);
      await IOUtils.makeDirectory(root, { ignoreExisting: true, createAncestors: true });
      await IOUtils.writeUTF8(PathUtils.join(root, "project-notes.md"), proj.projectNotes);
    } catch {
      // ignore
    }
  }
  proj.updatedAt = nowISO();
  await saveWorkspace();
  if (nameChanged) triggerCollectionSync(proj.id);
}

export async function deleteProject(projectId: string): Promise<void> {
  const ws = await loadWorkspace();
  if (ws.projects.length <= 1) throw new Error("至少需保留一个项目。");
  ws.projects = ws.projects.filter((p) => p.id !== projectId);
  if (ws.activeProjectId === projectId) ws.activeProjectId = ws.projects[0].id;
  await saveWorkspace();
}

export async function attachSourceFolder(projectId: string, name: string, root: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj || !root.trim()) return;
  const id = name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || uid("src");
  if (!proj.sources.some((s) => s.id === id)) {
    proj.sources.push({ id, name: name.trim() || id, root: root.trim() });
    recordTimeline(proj, "file", `附加源目录 @${id}`, root.trim());
    proj.updatedAt = nowISO();
    await saveWorkspace();
  }
}

export async function removeSourceFolder(projectId: string, sourceId: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  proj.sources = proj.sources.filter((s) => s.id !== sourceId);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

// --- Paper & Collection linking ---

export async function addItemsToProject(itemKeys: string[], projectId?: string): Promise<number> {
  const ws = await loadWorkspace();
  const proj = (projectId ? ws.projects.find((p) => p.id === projectId) : null) || (await getActiveProject());
  const set = new Set(proj.itemKeys);
  let added = 0;
  for (const k of itemKeys) {
    if (k && !set.has(k)) {
      set.add(k);
      added++;
    }
  }
  if (added > 0) {
    proj.itemKeys = [...set];
    recordTimeline(proj, "paper", `关联 ${added} 篇 Zotero 文献`);
    proj.updatedAt = nowISO();
    await saveWorkspace();
    triggerCollectionSync(proj.id);
  }
  return added;
}

export async function addItemsToBranch(projectId: string, branchId: string, itemKeys: string[]): Promise<number> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  const br = proj?.branches.find((b) => b.id === branchId);
  if (!proj || !br) return 0;
  const brSet = new Set(br.itemKeys || []);
  const projSet = new Set(proj.itemKeys || []);
  let added = 0;
  for (const k of itemKeys) {
    if (!k) continue;
    if (!brSet.has(k)) { brSet.add(k); added++; }
    projSet.add(k);
  }
  if (added > 0) {
    br.itemKeys = [...brSet];
    proj.itemKeys = [...projSet];
    br.updatedAt = nowISO();
    proj.updatedAt = br.updatedAt;
    recordTimeline(proj, "paper", `关联 ${added} 篇文献至分支「${br.title}」`);
    await saveWorkspace();
    triggerCollectionSync(proj.id);
  }
  return added;
}

export async function removeItemFromProject(itemKey: string, projectId?: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = (projectId ? ws.projects.find((p) => p.id === projectId) : null) || (await getActiveProject());
  proj.itemKeys = proj.itemKeys.filter((k) => k !== itemKey);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function linkCollectionToProject(collectionKey: string, projectId?: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = (projectId ? ws.projects.find((p) => p.id === projectId) : null) || (await getActiveProject());
  if (!collectionKey || proj.collectionKeys.includes(collectionKey)) return;
  proj.collectionKeys.push(collectionKey);
  recordTimeline(proj, "paper", `关联分类 ${collectionKey}`);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function unlinkCollectionFromProject(collectionKey: string, projectId?: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = (projectId ? ws.projects.find((p) => p.id === projectId) : null) || (await getActiveProject());
  proj.collectionKeys = proj.collectionKeys.filter((k) => k !== collectionKey);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function getProjectsForItemKey(itemKey: string): Promise<Array<{ id: string; name: string }>> {
  const ws = await loadWorkspace();
  return ws.projects.filter((p) => p.itemKeys.includes(itemKey)).map((p) => ({ id: p.id, name: p.name }));
}

// --- Project File System (Confined) ---

function classifyFileKind(ext: string): ProjectFileEntry["kind"] {
  const e = ext.toLowerCase();
  if (e === ".md" || e === ".rmd" || e === ".qmd") return "markdown";
  if ([".r", ".py", ".js", ".ts", ".json", ".yaml", ".yml", ".tex", ".bib", ".sql", ".sh", ".ps1", ".html", ".css"].includes(e)) return "code";
  if (e === ".csv" || e === ".tsv") return "table";
  if (e === ".docx") return "docx";
  if ([".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp"].includes(e)) return "image";
  if (e === ".pdf") return "pdf";
  if (e === ".txt" || e === ".log") return "text";
  return "other";
}

export function resolveConfinedPath(proj: ResearchProject, reported: string): { fullPath: string; relPath: string; sourceId?: string } {
  const clean = validateProjectRelativePath(reported);
  const alias = /^@([^/]+)\/(.+)$/.exec(clean);
  if (alias) {
    const src = proj.sources.find((s) => s.id === alias[1]);
    if (!src) throw new Error(`源目录 @${alias[1]} 尚未附加。`);
    const parts = alias[2].split("/");
    return { fullPath: PathUtils.join(src.root, ...parts), relPath: clean, sourceId: src.id };
  }
  const root = getEffectiveProjectRoot(proj);
  return { fullPath: PathUtils.join(root, ...clean.split("/")), relPath: clean };
}

export async function listProjectFiles(projectId: string, maxFiles = 300): Promise<ProjectFileEntry[]> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return [];
  await ensureProjectSeedFiles(proj);
  const results: ProjectFileEntry[] = [];

  const scanRoot = async (rootDir: string, prefix: string, sourceId?: string) => {
    if (!(await IOUtils.exists(rootDir))) return;
    const queue: Array<{ abs: string; rel: string; depth: number }> = [{ abs: rootDir, rel: "", depth: 0 }];
    while (queue.length && results.length < maxFiles) {
      const cur = queue.shift()!;
      if (cur.depth > 5) continue;
      let children: string[] = [];
      try {
        children = (await IOUtils.getChildren(cur.abs)) || [];
      } catch {
        continue;
      }
      for (const child of children) {
        if (results.length >= maxFiles) break;
        const name = PathUtils.filename(child);
        if (!name || name === ".git" || name === "node_modules" || name === "docx-history" || name.startsWith(".")) continue;
        try {
          const st = await IOUtils.stat(child);
          const rel = cur.rel ? `${cur.rel}/${name}` : name;
          if (st.type === "directory") {
            queue.push({ abs: child, rel, depth: cur.depth + 1 });
          } else if (st.type === "regular") {
            const dot = name.lastIndexOf(".");
            const ext = dot >= 0 ? name.slice(dot) : "";
            results.push({
              path: prefix ? `${prefix}/${rel}` : rel,
              name,
              ext,
              kind: classifyFileKind(ext),
              bytes: Number(st.size || 0),
              mtime: Number(st.lastModified || 0),
              sourceId,
            });
          }
        } catch {
          // skip unreadable
        }
      }
    }
  };

  await scanRoot(getEffectiveProjectRoot(proj), "");
  for (const s of proj.sources) {
    await scanRoot(s.root, `@${s.id}`, s.id);
  }
  return results.sort((a, b) => a.path.localeCompare(b.path));
}

export async function readProjectTextFile(projectId: string, relPath: string): Promise<{ content: string; mtime: number; bytes: number }> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  const { fullPath } = resolveConfinedPath(proj, relPath);
  const st = await IOUtils.stat(fullPath);
  const content = await IOUtils.readUTF8(fullPath);
  return { content, mtime: Number(st.lastModified || 0), bytes: Number(st.size || 0) };
}

export async function readProjectBinaryFile(projectId: string, relPath: string): Promise<{ bytes: Uint8Array; mtime: number }> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  const { fullPath } = resolveConfinedPath(proj, relPath);
  const st = await IOUtils.stat(fullPath);
  const bytes: Uint8Array = await IOUtils.read(fullPath);
  return { bytes, mtime: Number(st.lastModified || 0) };
}

export async function writeProjectTextFile(
  projectId: string,
  relPath: string,
  content: string,
  options: { author?: "user" | "agent"; summary?: string; baseContent?: string } = {},
): Promise<{ saved: boolean; conflict: boolean; mergedContent: string; sha256: string }> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  const { fullPath, relPath: clean } = resolveConfinedPath(proj, relPath);

  let finalContent = content;
  if (options.baseContent !== undefined && (await IOUtils.exists(fullPath))) {
    const diskContent = await IOUtils.readUTF8(fullPath);
    const mergeRes = mergeTextThreeWay(options.baseContent, content, diskContent);
    if (mergeRes.conflict) {
      return {
        saved: false,
        conflict: true,
        mergedContent: content,
        sha256: await sha256Hex(content),
      };
    }
    finalContent = mergeRes.merged;
  }

  await IOUtils.makeDirectory(PathUtils.parent(fullPath), { ignoreExisting: true, createAncestors: true });
  await IOUtils.writeUTF8(fullPath, finalContent);
  const hash = await sha256Hex(finalContent);

  const hist = proj.documentHistory[clean] || [];
  hist.unshift({
    id: uid("rev"),
    author: options.author || "user",
    summary: options.summary || "Saved document",
    content: finalContent,
    sha256: hash,
    createdAt: nowISO(),
  });
  if (hist.length > 24) hist.length = 24;
  proj.documentHistory[clean] = hist;
  recordTimeline(proj, "file", `保存文件 ${clean}`, options.summary);
  proj.updatedAt = nowISO();
  await saveWorkspace();

  return { saved: true, conflict: false, mergedContent: finalContent, sha256: hash };
}

export async function revertProjectDocument(projectId: string, relPath: string, revisionId: string): Promise<string> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  const hist = proj.documentHistory[relPath] || [];
  const rev = hist.find((r) => r.id === revisionId);
  if (!rev) throw new Error("Revision not found");
  await writeProjectTextFile(projectId, relPath, rev.content, { author: "user", summary: `Reverted to ${rev.id}` });
  return rev.content;
}

// --- Native DOCX Versioned Revision State ---

export async function inspectProjectDocx(projectId: string, relPath: string): Promise<DocxInspection> {
  const { bytes } = await readProjectBinaryFile(projectId, relPath);
  return inspectDocx(bytes);
}

async function archiveDocxSnapshot(
  proj: ResearchProject,
  relPath: string,
  prevBytes: Uint8Array,
  author: string,
  summary: string,
): Promise<void> {
  const digest = await sha256Hex(prevBytes);
  const snapDir = PathUtils.join(getEffectiveProjectRoot(proj), "docx-history");
  await IOUtils.makeDirectory(snapDir, { ignoreExisting: true, createAncestors: true });
  const id = uid("dv");
  const snapFile = `${id}.docx`;
  await IOUtils.write(PathUtils.join(snapDir, snapFile), prevBytes);
  const hist = proj.docxHistory[relPath] || [];
  hist.unshift({ id, digest, bytes: prevBytes.byteLength, author, summary, snapshotFile: snapFile, createdAt: nowISO() });
  if (hist.length > DOCX_LIMITS.maxHistory) hist.length = DOCX_LIMITS.maxHistory;
  proj.docxHistory[relPath] = hist;
}

export async function saveDocxRevisionDecision(
  projectId: string,
  relPath: string,
  expectedDigest: string,
  decision: { action: "accept" | "reject"; revisionId?: string; all?: boolean },
): Promise<{ digest: string; modifiedCount: number }> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  const { fullPath, relPath: clean } = resolveConfinedPath(proj, relPath);
  const currentBytes: Uint8Array = await IOUtils.read(fullPath);
  const currentDigest = await sha256Hex(currentBytes);
  if (expectedDigest && currentDigest !== expectedDigest) {
    throw new Error("DOCX changed on disk since last load (digest mismatch). Reload first.");
  }
  const applied = await applyDocxRevisionDecision(currentBytes, decision);
  await archiveDocxSnapshot(proj, clean, currentBytes, "user", `${decision.action} ${decision.all ? "all" : decision.revisionId}`);
  await IOUtils.write(fullPath, applied.bytes);
  recordTimeline(proj, "docx", `DOCX ${decision.action} (${applied.modifiedCount}) on ${clean}`);
  proj.updatedAt = nowISO();
  await saveWorkspace();
  return { digest: applied.digest, modifiedCount: applied.modifiedCount };
}

export async function saveDocxComment(
  projectId: string,
  relPath: string,
  expectedDigest: string,
  input: { paragraphIndex: number; author: string; text: string },
): Promise<{ digest: string; commentId: string }> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  const { fullPath, relPath: clean } = resolveConfinedPath(proj, relPath);
  const currentBytes: Uint8Array = await IOUtils.read(fullPath);
  const currentDigest = await sha256Hex(currentBytes);
  if (expectedDigest && currentDigest !== expectedDigest) {
    throw new Error("DOCX changed on disk since last load (digest mismatch). Reload first.");
  }
  const updated = await addDocxComment(currentBytes, input);
  await archiveDocxSnapshot(proj, clean, currentBytes, input.author || "user", `Comment on paragraph #${input.paragraphIndex + 1}`);
  await IOUtils.write(fullPath, updated.bytes);
  recordTimeline(proj, "docx", `Added DOCX comment #${updated.commentId} on ${clean}`);
  proj.updatedAt = nowISO();
  await saveWorkspace();
  return { digest: updated.digest, commentId: updated.commentId };
}

export async function restoreDocxVersion(projectId: string, relPath: string, versionId: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  const entry = (proj.docxHistory[relPath] || []).find((v) => v.id === versionId);
  if (!entry) throw new Error("DOCX version snapshot not found");
  const snapBytes: Uint8Array = await IOUtils.read(
    PathUtils.join(getEffectiveProjectRoot(proj), "docx-history", entry.snapshotFile),
  );
  const { fullPath } = resolveConfinedPath(proj, relPath);
  await IOUtils.write(fullPath, snapBytes);
  recordTimeline(proj, "docx", `Restored DOCX ${relPath} to version ${versionId}`);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function exportManuscriptAsDocx(projectId: string, targetPath?: string): Promise<string> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  const bytes = await createDocxFromMarkdown(proj.manuscript.title, proj.manuscript.content);
  const out = targetPath || PathUtils.join(getEffectiveProjectRoot(proj), "manuscript.docx");
  await IOUtils.makeDirectory(PathUtils.parent(out), { ignoreExisting: true, createAncestors: true });
  await IOUtils.write(out, bytes);
  recordTimeline(proj, "docx", "Exported manuscript to DOCX", out);
  proj.updatedAt = nowISO();
  await saveWorkspace();
  return out;
}

// --- Manuscript Pointer & 3s Disk Tracker ---

export async function setTrackedManuscript(projectId: string, relPath: string | null): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  if (!relPath) {
    proj.manuscript.trackedPath = null;
    proj.manuscript.status = "builtin";
    proj.manuscript.lastDiskMtime = null;
    proj.manuscript.lastDiskBytes = 0;
    await saveWorkspace();
    return;
  }
  const { fullPath, relPath: clean } = resolveConfinedPath(proj, relPath);
  proj.manuscript.trackedPath = clean;
  if (await IOUtils.exists(fullPath)) {
    const st = await IOUtils.stat(fullPath);
    proj.manuscript.status = "available";
    proj.manuscript.lastDiskMtime = Number(st.lastModified || 0);
    proj.manuscript.lastDiskBytes = Number(st.size || 0);
    if (!clean.toLowerCase().endsWith(".docx") && !clean.toLowerCase().endsWith(".pdf")) {
      const txt = await IOUtils.readUTF8(fullPath);
      proj.manuscript.content = txt;
      proj.manuscript.lastBaseContent = txt;
    }
  } else {
    proj.manuscript.status = "missing";
  }
  recordTimeline(proj, "file", `选定终稿文件：${clean}`);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function pollTrackedManuscript(
  projectId: string,
  localContent: string,
): Promise<{ status: ManuscriptState["status"]; bytes: number; mtime: number | null; updatedContent?: string; conflict?: boolean }> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj || !proj.manuscript.trackedPath) {
    return { status: "builtin", bytes: localContent.length, mtime: null };
  }
  const { fullPath, relPath } = resolveConfinedPath(proj, proj.manuscript.trackedPath);
  if (!(await IOUtils.exists(fullPath))) {
    proj.manuscript.status = "missing";
    return { status: "missing", bytes: 0, mtime: null };
  }
  const st = await IOUtils.stat(fullPath);
  const mtime = Number(st.lastModified || 0);
  const bytes = Number(st.size || 0);
  proj.manuscript.status = "available";

  if (mtime !== proj.manuscript.lastDiskMtime && !relPath.toLowerCase().endsWith(".docx") && !relPath.toLowerCase().endsWith(".pdf")) {
    const diskText = await IOUtils.readUTF8(fullPath);
    const merged = mergeTextThreeWay(proj.manuscript.lastBaseContent || localContent, localContent, diskText);
    proj.manuscript.lastDiskMtime = mtime;
    proj.manuscript.lastDiskBytes = bytes;
    if (!merged.conflict) {
      proj.manuscript.lastBaseContent = diskText;
      proj.manuscript.content = merged.merged;
      return { status: "available", bytes, mtime, updatedContent: merged.merged, conflict: false };
    }
    return { status: "available", bytes, mtime, conflict: true };
  }
  return { status: "available", bytes, mtime };
}

export async function updateManuscript(projectId: string, patch: Partial<ManuscriptState>): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  if (patch.title !== undefined) proj.manuscript.title = patch.title;
  if (patch.content !== undefined) {
    proj.manuscript.content = patch.content;
    if (proj.manuscript.trackedPath && !proj.manuscript.trackedPath.toLowerCase().endsWith(".docx")) {
      try {
        const { fullPath } = resolveConfinedPath(proj, proj.manuscript.trackedPath);
        await IOUtils.writeUTF8(fullPath, patch.content);
        const st = await IOUtils.stat(fullPath);
        proj.manuscript.lastDiskMtime = Number(st.lastModified || 0);
        proj.manuscript.lastDiskBytes = Number(st.size || 0);
        proj.manuscript.lastBaseContent = patch.content;
      } catch {
        // ignore
      }
    }
  }
  if (patch.citationStyle !== undefined) proj.manuscript.citationStyle = patch.citationStyle;
  proj.manuscript.updatedAt = nowISO();
  proj.updatedAt = proj.manuscript.updatedAt;
  await saveWorkspace();
}

// --- 32-Level Recursive Branches, Snapshots & Parent Inbox Handoffs ---

export async function addBranch(
  projectId: string,
  title: string,
  parentId: string | null,
  goal = "",
  sourceMessageId: string | null = null,
): Promise<StudyBranch> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  if (parentId) {
    const parentDepth = getBranchDepth(proj.branches, parentId);
    if (parentDepth + 1 >= BRANCH_LIMITS.maxDepth) {
      throw new Error(`Maximum branch depth (${BRANCH_LIMITS.maxDepth}) reached.`);
    }
  }

  const ts = nowISO();
  const snapshots = [];
  let activeSnapshotId: string | null = null;
  if (parentId) {
    const parent = proj.branches.find((b) => b.id === parentId);
    if (parent) {
      const ancestors = getBranchAncestors(proj.branches, parentId);
      const snap = await createParentContextSnapshot({
        id: uid("snap"),
        projectName: proj.name,
        researchQuestion: proj.researchQuestion,
        falsifier: proj.falsifier,
        ancestors,
        parentBranch: parent,
        sourceMessageId,
        createdAt: ts,
      });
      snapshots.push(snap);
      activeSnapshotId = snap.id;
    }
  }

  const branch: StudyBranch = {
    id: uid("br"),
    parentId,
    sourceMessageId,
    title: title.trim() || "New Branch",
    goal,
    status: "active",
    summary: "",
    handoffNote: "",
    snapshots,
    activeSnapshotId,
    handoffs: [],
    messages: [],
    createdAt: ts,
    updatedAt: ts,
  };
  proj.branches.push(branch);
  recordTimeline(proj, "branch", `创建分支「${branch.title}」`, parentId ? "派生子分支并冻结父级快照" : "根分支");
  proj.updatedAt = ts;
  await saveWorkspace();
  triggerCollectionSync(proj.id);
  return branch;
}

export async function syncBranchParentSnapshot(projectId: string, branchId: string): Promise<StudyBranch | null> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  const br = proj?.branches.find((b) => b.id === branchId);
  if (!proj || !br || !br.parentId) return null;
  const parent = proj.branches.find((b) => b.id === br.parentId);
  if (!parent) return null;

  const ancestors = getBranchAncestors(proj.branches, parent.id);
  const latestMsgId = parent.messages[parent.messages.length - 1]?.id ?? null;
  const snap = await createParentContextSnapshot({
    id: uid("snap"),
    projectName: proj.name,
    researchQuestion: proj.researchQuestion,
    falsifier: proj.falsifier,
    ancestors,
    parentBranch: parent,
    sourceMessageId: latestMsgId,
  });
  br.snapshots.push(snap);
  while (br.snapshots.length > BRANCH_LIMITS.maxSnapshotsPerBranch) {
    br.snapshots.shift();
  }
  br.activeSnapshotId = snap.id;
  br.updatedAt = nowISO();
  recordTimeline(proj, "branch", `同步父级最新上下文至「${br.title}」`, `SHA-256 ${snap.sha256.slice(0, 12)}`);
  await saveWorkspace();
  return br;
}

export async function submitBranchHandoff(
  projectId: string,
  childBranchId: string,
  input: { summary: string; sourceMessageId?: string | null; filePaths?: string[] },
): Promise<BranchHandoff> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  const child = proj?.branches.find((b) => b.id === childBranchId);
  if (!proj || !child || !child.parentId) {
    throw new Error("Only child branches can submit a handoff to a parent branch.");
  }
  const parent = proj.branches.find((b) => b.id === child.parentId);
  if (!parent) throw new Error("Parent branch not found.");

  const relPaths = (input.filePaths || []).filter(Boolean).slice(0, BRANCH_LIMITS.maxHandoffFiles);
  const files: HandoffFileRef[] = [];
  for (const p of relPaths) {
    const { fullPath, relPath } = resolveConfinedPath(proj, p);
    const bytes: Uint8Array = await IOUtils.read(fullPath);
    if (bytes.byteLength > BRANCH_LIMITS.maxHandoffFileBytes) {
      throw new Error(`File ${relPath} exceeds 8 MiB handoff limit.`);
    }
    files.push({ path: relPath, bytes: bytes.byteLength, sha256: await sha256Hex(bytes) });
  }

  const handoff: BranchHandoff = {
    id: uid("ho"),
    fromBranchId: child.id,
    fromBranchTitle: child.title,
    toBranchId: parent.id,
    sourceMessageId: input.sourceMessageId ?? child.messages[child.messages.length - 1]?.id ?? null,
    childMessageCountAtSubmit: child.messages.length,
    summary: input.summary.trim(),
    files,
    decision: "pending",
    reviewComment: "",
    submittedAt: nowISO(),
  };

  parent.handoffs.unshift(handoff);
  if (parent.handoffs.length > BRANCH_LIMITS.maxHandoffsPerParent) {
    parent.handoffs.length = BRANCH_LIMITS.maxHandoffsPerParent;
  }
  child.handoffNote = handoff.summary;
  recordTimeline(proj, "handoff", `子分支「${child.title}」向「${parent.title}」交回成果`, `${files.length} 个文件`);
  proj.updatedAt = nowISO();
  await saveWorkspace();
  return handoff;
}

export async function reviewBranchHandoff(
  projectId: string,
  parentBranchId: string,
  handoffId: string,
  decision: Exclude<HandoffDecision, "pending">,
  reviewComment = "",
): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  const parent = proj?.branches.find((b) => b.id === parentBranchId);
  const ho = parent?.handoffs.find((h) => h.id === handoffId);
  if (!proj || !parent || !ho) return;
  ho.decision = decision;
  ho.reviewComment = reviewComment.trim();
  ho.reviewedAt = nowISO();
  const child = proj.branches.find((b) => b.id === ho.fromBranchId);
  if (child && decision === "accepted") {
    child.status = "accepted";
  }
  recordTimeline(proj, "handoff", `交接审阅（${decision === "accepted" ? "已接纳" : "需修改"}）：${ho.fromBranchTitle}`, reviewComment);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function checkHandoffStale(
  projectId: string,
  handoff: BranchHandoff,
): Promise<{ stale: boolean; reasons: string[] }> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return { stale: false, reasons: [] };
  const child = proj.branches.find((b) => b.id === handoff.fromBranchId);
  const checks: HandoffFileCheck[] = [];
  for (const f of handoff.files || []) {
    try {
      const { fullPath } = resolveConfinedPath(proj, f.path);
      if (!(await IOUtils.exists(fullPath))) {
        checks.push({ path: f.path, exists: false });
      } else {
        const bytes: Uint8Array = await IOUtils.read(fullPath);
        checks.push({ path: f.path, exists: true, bytes: bytes.byteLength, sha256: await sha256Hex(bytes) });
      }
    } catch {
      checks.push({ path: f.path, exists: false });
    }
  }
  return evaluateHandoffStaleness(handoff, child, checks);
}

export async function updateBranch(
  projectId: string,
  branchId: string,
  patch: Partial<Pick<StudyBranch, "title" | "goal" | "status" | "summary" | "handoffNote">>,
): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  const br = proj?.branches.find((b) => b.id === branchId);
  if (!proj || !br) return;
  const structureChanged =
    (patch.title !== undefined && patch.title.trim() !== br.title) ||
    (patch.status !== undefined && patch.status !== br.status);
  if (patch.title !== undefined) br.title = patch.title.trim() || br.title;
  if (patch.goal !== undefined) br.goal = patch.goal;
  if (patch.status !== undefined) br.status = patch.status as BranchStatus;
  if (patch.summary !== undefined) br.summary = patch.summary;
  if (patch.handoffNote !== undefined) br.handoffNote = patch.handoffNote;
  br.updatedAt = nowISO();
  proj.updatedAt = br.updatedAt;
  await saveWorkspace();
  if (structureChanged) triggerCollectionSync(proj.id);
}

export async function trashOrRestoreBranch(projectId: string, branchId: string, trash: boolean): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  const br = proj?.branches.find((b) => b.id === branchId);
  if (!proj || !br) return;
  br.status = trash ? "trashed" : "active";
  br.updatedAt = nowISO();
  proj.updatedAt = br.updatedAt;
  await saveWorkspace();
  if (!trash) triggerCollectionSync(proj.id);
}

export async function deleteBranchPermanently(projectId: string, branchId: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj || proj.branches.length <= 1) return;
  const toDelete = new Set<string>([branchId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const b of proj.branches) {
      if (b.parentId && toDelete.has(b.parentId) && !toDelete.has(b.id)) {
        toDelete.add(b.id);
        changed = true;
      }
    }
  }
  proj.branches = proj.branches.filter((b) => !toDelete.has(b.id));
  if (!proj.branches.length) {
    proj.branches = createEmptyProject(proj.name).branches;
  }
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function appendBranchMessage(
  projectId: string,
  branchId: string,
  role: BranchMessage["role"],
  content: string,
  itemKeys: string[] = [],
): Promise<BranchMessage> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  const br = proj?.branches.find((b) => b.id === branchId);
  if (!proj || !br) throw new Error("Branch not found");
  const msg: BranchMessage = {
    id: uid("msg"),
    role,
    content,
    itemKeys,
    snapshotId: br.activeSnapshotId || undefined,
    createdAt: nowISO(),
  };
  br.messages.push(msg);
  br.updatedAt = msg.createdAt;
  proj.updatedAt = msg.createdAt;
  await saveWorkspace();
  if (itemKeys.length > 0) triggerCollectionSync(proj.id);
  return msg;
}

// --- Clips & Media Region Annotations ---

export async function addClip(clip: Omit<ResearchClip, "id" | "createdAt">, projectId?: string): Promise<ResearchClip> {
  const ws = await loadWorkspace();
  const proj = (projectId ? ws.projects.find((p) => p.id === projectId) : null) || (await getActiveProject());
  const rec: ResearchClip = { ...clip, id: uid("clip"), createdAt: nowISO() };
  proj.clips.unshift(rec);
  if (clip.itemKey && !proj.itemKeys.includes(clip.itemKey)) proj.itemKeys.push(clip.itemKey);
  recordTimeline(proj, "clip", `剪藏自 [@${clip.citationKey || clip.itemKey}]`, clip.text.slice(0, 80));
  proj.updatedAt = rec.createdAt;
  await saveWorkspace();
  return rec;
}

export async function deleteClip(projectId: string, clipId: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  proj.clips = proj.clips.filter((c) => c.id !== clipId);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function addMediaAnnotation(
  projectId: string,
  ann: Omit<MediaAnnotation, "id" | "replies" | "status" | "createdAt">,
): Promise<MediaAnnotation> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  const rec: MediaAnnotation = { ...ann, id: uid("ma"), status: "open", replies: [], createdAt: nowISO() };
  proj.mediaAnnotations.unshift(rec);
  recordTimeline(proj, "clip", `批注图片区域：${ann.filePath}`, ann.label);
  proj.updatedAt = rec.createdAt;
  await saveWorkspace();
  return rec;
}

export async function replyMediaAnnotation(projectId: string, annId: string, author: string, text: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  const ann = proj?.mediaAnnotations.find((a) => a.id === annId);
  if (!proj || !ann || !text.trim()) return;
  ann.replies.push({ id: uid("rep"), author: author || "User", text: text.trim(), createdAt: nowISO() });
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function decideMediaAnnotation(projectId: string, annId: string, status: MediaAnnotation["status"]): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  const ann = proj?.mediaAnnotations.find((a) => a.id === annId);
  if (!proj || !ann) return;
  ann.status = status;
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

// --- Matrix, Tasks, Answers, Skills, Runs ---

export async function addMatrixColumn(projectId: string, columnName: string): Promise<void> {
  const clean = columnName.trim();
  if (!clean) return;
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj || proj.matrixColumns.includes(clean)) return;
  proj.matrixColumns.push(clean);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function removeMatrixColumn(projectId: string, columnName: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  proj.matrixColumns = proj.matrixColumns.filter((c) => c !== columnName);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function setMatrixCell(projectId: string, itemKey: string, columnName: string, value: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  if (!proj.matrixCells[itemKey]) proj.matrixCells[itemKey] = {};
  proj.matrixCells[itemKey][columnName] = value;
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function upsertTask(projectId: string, task: Partial<TaskItem> & { title: string }): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  const existing = task.id ? proj.tasks.find((t) => t.id === task.id) : null;
  if (existing) {
    Object.assign(existing, task, { updatedAt: nowISO() });
  } else {
    proj.tasks.unshift({
      id: uid("tk"),
      title: task.title.trim(),
      owner: task.owner || "human",
      status: task.status || "todo",
      branchId: task.branchId,
      note: task.note,
      updatedAt: nowISO(),
    });
  }
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function deleteTask(projectId: string, taskId: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  proj.tasks = proj.tasks.filter((t) => t.id !== taskId);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function upsertAnswer(projectId: string, ans: Partial<AnswerCard> & { question: string; answer: string }): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  const existing = ans.id ? proj.answers.find((a) => a.id === ans.id) : null;
  if (existing) {
    Object.assign(existing, ans, { updatedAt: nowISO() });
  } else {
    proj.answers.unshift({
      id: uid("ans"),
      question: ans.question.trim(),
      answer: ans.answer.trim(),
      citations: ans.citations || [],
      branchId: ans.branchId,
      status: ans.status || "draft",
      updatedAt: nowISO(),
    });
  }
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function saveSkill(
  projectId: string,
  input: { id?: string; name: string; description: string; content: string; author: string; reason: string; evidence: string; enabled?: boolean },
): Promise<SkillEntry> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  const ts = nowISO();
  const rev: SkillRevision = {
    id: uid("skv"),
    author: input.author || "user",
    reason: input.reason || "Updated skill",
    evidence: input.evidence || "",
    content: input.content,
    createdAt: ts,
  };
  let skill = input.id ? proj.skills.find((s) => s.id === input.id) : undefined;
  if (skill) {
    skill.name = input.name.trim() || skill.name;
    skill.description = input.description;
    skill.content = input.content;
    if (input.enabled !== undefined) skill.enabled = input.enabled;
    skill.history.unshift(rev);
    if (skill.history.length > 20) skill.history.length = 20;
    skill.updatedAt = ts;
  } else {
    skill = {
      id: uid("sk"),
      name: input.name.trim() || "Untitled Skill",
      description: input.description,
      content: input.content,
      enabled: input.enabled !== false,
      reviewStatus: "draft",
      history: [rev],
      updatedAt: ts,
    };
    proj.skills.push(skill);
  }
  // Persist SKILL.md copy inside project skills directory
  try {
    const slug = skill.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || skill.id;
    const skillDir = PathUtils.join(getEffectiveProjectRoot(proj), "skills", slug);
    await IOUtils.makeDirectory(skillDir, { ignoreExisting: true, createAncestors: true });
    await IOUtils.writeUTF8(PathUtils.join(skillDir, "SKILL.md"), skill.content);
  } catch {
    // ignore
  }
  recordTimeline(proj, "skill", `保存技能「${skill.name}」`, input.reason);
  proj.updatedAt = ts;
  await saveWorkspace();
  return skill;
}

export async function reviewSkill(projectId: string, skillId: string, reviewStatus: SkillEntry["reviewStatus"], enabled?: boolean): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  const sk = proj?.skills.find((s) => s.id === skillId);
  if (!proj || !sk) return;
  sk.reviewStatus = reviewStatus;
  if (enabled !== undefined) sk.enabled = enabled;
  sk.updatedAt = nowISO();
  await saveWorkspace();
}

export async function undoSkill(projectId: string, skillId: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  const sk = proj?.skills.find((s) => s.id === skillId);
  if (!proj || !sk || sk.history.length < 2) return;
  sk.history.shift();
  sk.content = sk.history[0].content;
  sk.updatedAt = nowISO();
  recordTimeline(proj, "skill", `撤销技能「${sk.name}」上次修改`);
  await saveWorkspace();
}

export async function saveNotebookCells(projectId: string, cells: NotebookCell[]): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  proj.notebookCells = cells;
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function recordRun(projectId: string, run: Omit<RunRecord, "id" | "createdAt">): Promise<RunRecord> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  const rec: RunRecord = { ...run, id: uid("run"), createdAt: nowISO() };
  proj.runs.unshift(rec);
  if (proj.runs.length > 60) proj.runs.length = 60;
  recordTimeline(proj, "run", `[${run.kind.toUpperCase()}] 退出码 ${run.exitCode}（${run.durationMs} ms）`, run.codeOrCmd.slice(0, 80));
  proj.updatedAt = rec.createdAt;
  await saveWorkspace();
  return rec;
}

// --- Artifact Integrity Check & Evidence Bundle ZIP Export ---

export async function buildEvidenceBundleZip(
  projectId: string,
  extraPayloads: { papersJson: string; bibtex: string; matrixCsv: string },
): Promise<{ zipBytes: Uint8Array; manifest: ReturnType<typeof buildEvidenceManifest> }> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("Project not found");
  const enc = new TextEncoder();
  const entries = new Map<string, Uint8Array>();
  const manifestFiles: EvidenceManifestFile[] = [];

  const addFile = async (rel: string, data: string | Uint8Array, kind: string) => {
    const bytes = typeof data === "string" ? enc.encode(data) : data;
    entries.set(rel, bytes);
    manifestFiles.push({ path: rel, bytes: bytes.byteLength, sha256: await sha256Hex(bytes), kind });
  };

  await addFile("project.json", JSON.stringify({
    name: proj.name,
    description: proj.description,
    researchQuestion: proj.researchQuestion,
    falsifier: proj.falsifier,
    tasks: proj.tasks,
    answers: proj.answers,
  }, null, 2), "metadata");
  await addFile("papers.json", extraPayloads.papersJson, "literature");
  await addFile("references.bib", extraPayloads.bibtex, "bibliography");
  await addFile("matrix.csv", extraPayloads.matrixCsv, "matrix");
  await addFile("branches.json", JSON.stringify(proj.branches, null, 2), "branches");
  await addFile("clips.json", JSON.stringify(proj.clips, null, 2), "evidence");
  await addFile("project-notes.md", proj.projectNotes, "notes");
  await addFile("manuscript.md", proj.manuscript.content, "manuscript");
  await addFile("timeline.json", JSON.stringify(proj.timeline, null, 2), "timeline");
  for (const sk of proj.skills) {
    const slug = sk.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || sk.id;
    await addFile(`skills/${slug}/SKILL.md`, sk.content, "skill");
  }

  const manifest = buildEvidenceManifest({
    projectName: proj.name,
    pluginVersion: ADDON_VERSION,
    files: manifestFiles,
  });
  entries.set("MANIFEST.json", enc.encode(JSON.stringify(manifest, null, 2)));
  const zipBytes = await writeZip(entries);
  recordTimeline(proj, "export", `导出证据包 ZIP（共 ${manifestFiles.length} 个文件）`);
  await saveWorkspace();
  return { zipBytes, manifest };
}

export async function deleteProjectFile(projectId: string, relPath: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("项目不存在");
  const { fullPath, relPath: clean } = resolveConfinedPath(proj, relPath);
  if (await IOUtils.exists(fullPath)) {
    await IOUtils.remove(fullPath, { ignoreAbsent: true });
  }
  recordTimeline(proj, "file", `删除文件 ${clean}`);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function renameProjectFile(projectId: string, oldRelPath: string, newRelPath: string): Promise<string> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("项目不存在");
  const from = resolveConfinedPath(proj, oldRelPath);
  const to = resolveConfinedPath(proj, newRelPath);
  await IOUtils.makeDirectory(PathUtils.parent(to.fullPath), { ignoreExisting: true, createAncestors: true });
  await IOUtils.move(from.fullPath, to.fullPath);
  if (proj.manuscript.trackedPath === from.relPath) {
    proj.manuscript.trackedPath = to.relPath;
  }
  if (proj.documentHistory[from.relPath]) {
    proj.documentHistory[to.relPath] = proj.documentHistory[from.relPath];
    delete proj.documentHistory[from.relPath];
  }
  recordTimeline(proj, "file", `重命名文件 ${from.relPath} → ${to.relPath}`);
  proj.updatedAt = nowISO();
  await saveWorkspace();
  return to.relPath;
}

export async function importExternalFile(projectId: string, srcAbsPath: string, targetRelPath?: string): Promise<string> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error("项目不存在");
  const baseName = PathUtils.filename(srcAbsPath) || `import_${Date.now()}`;
  const rawRel = targetRelPath?.trim() || baseName;
  const { fullPath, relPath } = resolveConfinedPath(proj, rawRel);
  const bytes: Uint8Array = await IOUtils.read(srcAbsPath);
  await IOUtils.makeDirectory(PathUtils.parent(fullPath), { ignoreExisting: true, createAncestors: true });
  await IOUtils.write(fullPath, bytes);
  recordTimeline(proj, "file", `导入本地文件 ${relPath}`, `${bytes.byteLength} B`);
  proj.updatedAt = nowISO();
  await saveWorkspace();
  return relPath;
}

export async function deleteAnswer(projectId: string, answerId: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  proj.answers = proj.answers.filter((a) => a.id !== answerId);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export async function deleteSkill(projectId: string, skillId: string): Promise<void> {
  const ws = await loadWorkspace();
  const proj = ws.projects.find((p) => p.id === projectId);
  if (!proj) return;
  proj.skills = proj.skills.filter((s) => s.id !== skillId);
  proj.updatedAt = nowISO();
  await saveWorkspace();
}

export function getStoreFilePath(): string {
  try {
    return getStorePath();
  } catch {
    return "";
  }
}
