declare const Zotero: any;
declare const Services: any;
declare const IOUtils: any;
declare const PathUtils: any;

export type SkillSourceApp = "antigravity" | "codex" | "agents" | "claude" | "project";

export interface ExternalSkillInfo {
  id: string;
  name: string;
  description: string;
  sourceApp: SkillSourceApp;
  sourceLabel: string;
  pluginName?: string;
  compatibleAgents: Array<"antigravity" | "codex" | "claude" | "gemini" | "api">;
  filePath: string;
  dirName: string;
  bytes: number;
  mtime: number;
}

export interface ExternalSkillsReport {
  scannedAt: string;
  total: number;
  counts: Record<SkillSourceApp, number>;
  roots: Array<{ sourceApp: SkillSourceApp; label: string; path: string; count: number }>;
  skills: ExternalSkillInfo[];
}

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".tmp",
  "tmp",
  "temp",
  "skill-backups",
  "backups",
  "backups_state",
  "worktrees",
  "sessions",
  "archived_sessions",
  "log",
  "logs",
  "sqlite",
  "__pycache__",
  ".venv",
  "venv",
  "dist",
  "build",
]);

let cachedReport: ExternalSkillsReport | null = null;
const knownSkillPaths = new Set<string>();
const contentCache = new Map<string, string>();

function envGet(name: string): string {
  try {
    return String(Services.env.get(name) || "");
  } catch {
    return "";
  }
}

function getUserHome(): string {
  return envGet("USERPROFILE") || envGet("HOME") || "";
}

function normKey(p: string): string {
  const s = String(p || "").trim();
  return Zotero?.isWin ? s.replace(/\//g, "\\").toLowerCase() : s;
}

async function listDirSafe(dir: string): Promise<string[]> {
  try {
    if (!(await IOUtils.exists(dir))) return [];
    const kids = await IOUtils.getChildren(dir);
    return Array.isArray(kids) ? kids.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Pure-JS YAML frontmatter parser for SKILL.md (supports folded `>-`, literal `|`, quoted strings).
 */
export function parseSkillFrontmatter(markdown: string, fallbackName: string): { name: string; description: string } {
  const text = String(markdown || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  let name = "";
  let description = "";

  const fmMatch = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(text);
  if (fmMatch) {
    const lines = fmMatch[1].split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
      if (!kv) continue;
      const key = kv[1].toLowerCase();
      let val = kv[2].trim();
      if (val === ">" || val === ">-" || val === "|" || val === "|-") {
        const block: string[] = [];
        while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]) || lines[i + 1].trim() === "")) {
          i++;
          if (lines[i].trim()) block.push(lines[i].trim());
        }
        val = block.join(" ");
      } else {
        val = val.replace(/^["'](.*)["']$/, "$1").trim();
      }
      if (key === "name" && val) name = val;
      if (key === "description" && val) description = val;
    }
  }

  const body = fmMatch ? text.slice(fmMatch[0].length) : text;
  if (!name) {
    const h1 = /^#\s+(.+)$/m.exec(body);
    name = h1 ? h1[1].trim() : fallbackName;
  }
  if (!description) {
    const para = body
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("#") && !l.startsWith("```") && !l.startsWith("---"));
    description = para ? para.slice(0, 180) : "";
  }

  return {
    name: (name || fallbackName || "未命名技能").slice(0, 96),
    description: description.replace(/\s+/g, " ").trim().slice(0, 280),
  };
}

function inferCompatibleAgents(sourceApp: SkillSourceApp): ExternalSkillInfo["compatibleAgents"] {
  if (sourceApp === "antigravity") return ["antigravity", "api"];
  if (sourceApp === "codex") return ["codex", "api"];
  if (sourceApp === "agents") return ["antigravity", "codex", "claude", "gemini", "api"];
  if (sourceApp === "claude") return ["claude", "antigravity", "codex", "api"];
  return ["antigravity", "codex", "claude", "gemini", "api"];
}

function inferPluginName(filePath: string, rootPath: string): string | undefined {
  const rel = filePath.slice(rootPath.length).replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = rel.split("/").filter(Boolean);
  // e.g. chemistry/skills/rdkit/SKILL.md -> chemistry
  // e.g. cache/openai-api-curated/life-science-research/<hash>/skills/alphafold-skill/SKILL.md -> life-science-research
  const skIdx = parts.lastIndexOf("skills");
  if (skIdx > 0) {
    const prev = parts[skIdx - 1];
    if (/^[0-9a-f]{6,}$/i.test(prev) && skIdx >= 2) return parts[skIdx - 2];
    return prev;
  }
  if (parts[0] === ".system") return "system";
  return undefined;
}

export async function discoverExternalSkills(opts: {
  force?: boolean;
  projectRoot?: string;
} = {}): Promise<ExternalSkillsReport> {
  if (cachedReport && !opts.force && !opts.projectRoot) return cachedReport;

  const home = getUserHome();
  const codexHome = envGet("CODEX_HOME") || (home ? PathUtils.join(home, ".codex") : "");

  const scanSpecs: Array<{
    sourceApp: SkillSourceApp;
    label: string;
    path: string;
    maxDepth: number;
  }> = [];

  if (home) {
    // 1. Antigravity official discovery roots (global skills, installed plugins, builtin skills)
    scanSpecs.push(
      { sourceApp: "antigravity", label: "Antigravity 全局技能", path: PathUtils.join(home, ".gemini", "config", "skills"), maxDepth: 3 },
      { sourceApp: "antigravity", label: "Antigravity 插件技能", path: PathUtils.join(home, ".gemini", "config", "plugins"), maxDepth: 4 },
      { sourceApp: "antigravity", label: "Antigravity 内置技能", path: PathUtils.join(home, ".gemini", "antigravity", "builtin", "skills"), maxDepth: 3 },
    );

    // 2. Codex official skill & plugin roots (skipping .tmp / skill-backups automatically)
    if (codexHome) {
      scanSpecs.push(
        { sourceApp: "codex", label: "Codex 技能库", path: PathUtils.join(codexHome, "skills"), maxDepth: 4 },
        { sourceApp: "codex", label: "Codex 插件技能", path: PathUtils.join(codexHome, "plugins"), maxDepth: 6 },
      );
    }

    // 3. Universal .agents shared skills (loaded natively by both Antigravity & Codex!)
    scanSpecs.push({ sourceApp: "agents", label: "通用 .agents 共享技能", path: PathUtils.join(home, ".agents", "skills"), maxDepth: 3 });

    // 4. Claude Code skills
    scanSpecs.push({ sourceApp: "claude", label: "Claude Code 技能库", path: PathUtils.join(home, ".claude", "skills"), maxDepth: 4 });
  }

  if (opts.projectRoot) {
    scanSpecs.push(
      { sourceApp: "project", label: "项目 .agents 技能", path: PathUtils.join(opts.projectRoot, ".agents", "skills"), maxDepth: 3 },
      { sourceApp: "project", label: "项目本地技能", path: PathUtils.join(opts.projectRoot, "skills"), maxDepth: 3 },
    );
  }

  const skills: ExternalSkillInfo[] = [];
  const seenFile = new Set<string>();
  const seenKey = new Set<string>();
  const rootsSummary: ExternalSkillsReport["roots"] = [];
  const MAX_SKILLS = 1200;

  for (const spec of scanSpecs) {
    if (!spec.path) continue;
    let exists = false;
    try {
      exists = await IOUtils.exists(spec.path);
    } catch {
      exists = false;
    }
    if (!exists) continue;

    let rootCount = 0;
    const foundFiles: string[] = [];

    const walk = async (dir: string, depth: number): Promise<void> => {
      if (depth > spec.maxDepth || skills.length + foundFiles.length >= MAX_SKILLS) return;
      const kids = await listDirSafe(dir);
      // Fast check: if SKILL.md exists right here, record it and don't descend into references/assets subdirs
      let hasSkillMd = false;
      for (const k of kids) {
        const fn = PathUtils.filename(k);
        if (fn.toLowerCase() === "skill.md") {
          foundFiles.push(k);
          hasSkillMd = true;
          break;
        }
      }
      if (hasSkillMd) return;

      for (const k of kids) {
        if (skills.length + foundFiles.length >= MAX_SKILLS) break;
        const fn = PathUtils.filename(k);
        if (!fn || SKIP_DIRS.has(fn.toLowerCase())) continue;
        // Skip hidden dirs EXCEPT .system (Codex system skills)
        if (fn.startsWith(".") && fn !== ".system") continue;
        try {
          const st = await IOUtils.stat(k);
          if (st.type === "directory") {
            await walk(k, depth + 1);
          }
        } catch {
          // ignore unreadable entry
        }
      }
    };

    await walk(spec.path, 0);

    for (const fp of foundFiles) {
      const fKey = normKey(fp);
      if (seenFile.has(fKey)) continue;
      seenFile.add(fKey);

      try {
        const st = await IOUtils.stat(fp);
        if (Number(st.size || 0) > 512 * 1024) continue;
        const raw = await IOUtils.readUTF8(fp);
        const parentDir = PathUtils.parent(fp);
        const dirName = PathUtils.filename(parentDir) || "skill";
        const parsed = parseSkillFrontmatter(raw, dirName);
        const pluginName = inferPluginName(fp, spec.path);
        const dedupeKey = `${spec.sourceApp}::${parsed.name.toLowerCase()}::${pluginName || ""}`;
        if (seenKey.has(dedupeKey)) continue;
        seenKey.add(dedupeKey);

        knownSkillPaths.add(fKey);
        contentCache.set(fKey, raw);

        const sourceLabel = pluginName ? `${spec.label} (${pluginName})` : spec.label;
        skills.push({
          id: `${spec.sourceApp}_${dirName}_${rootCount}_${fKey.length}`,
          name: parsed.name,
          description: parsed.description,
          sourceApp: spec.sourceApp,
          sourceLabel,
          pluginName,
          compatibleAgents: inferCompatibleAgents(spec.sourceApp),
          filePath: fp,
          dirName,
          bytes: Number(st.size || raw.length),
          mtime: Number(st.lastModified || 0),
        });
        rootCount++;
      } catch {
        // skip unreadable file
      }
    }

    rootsSummary.push({
      sourceApp: spec.sourceApp,
      label: spec.label,
      path: spec.path,
      count: rootCount,
    });
  }

  skills.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));

  const counts: Record<SkillSourceApp, number> = {
    antigravity: 0,
    codex: 0,
    agents: 0,
    claude: 0,
    project: 0,
  };
  for (const s of skills) counts[s.sourceApp]++;

  const report: ExternalSkillsReport = {
    scannedAt: new Date().toISOString(),
    total: skills.length,
    counts,
    roots: rootsSummary,
    skills,
  };

  if (!opts.projectRoot) cachedReport = report;
  return report;
}

export async function searchExternalSkills(opts: {
  query?: string;
  sourceApp?: SkillSourceApp | "all" | "for-antigravity" | "for-codex";
  limit?: number;
  force?: boolean;
  projectRoot?: string;
} = {}): Promise<{ report: ExternalSkillsReport; matches: ExternalSkillInfo[] }> {
  const report = await discoverExternalSkills({ force: opts.force, projectRoot: opts.projectRoot });
  const q = String(opts.query || "").trim().toLowerCase();
  const scope = opts.sourceApp || "all";

  let list = report.skills.filter((s) => {
    if (scope === "all") return true;
    if (scope === "for-antigravity") {
      return s.sourceApp === "antigravity" || s.sourceApp === "agents" || s.sourceApp === "project";
    }
    if (scope === "for-codex") {
      return s.sourceApp === "codex" || s.sourceApp === "agents" || s.sourceApp === "project";
    }
    return s.sourceApp === scope;
  });

  if (q) {
    const terms = q.split(/\s+/).filter(Boolean);
    list = list
      .map((s) => {
        const hay = `${s.name} ${s.dirName} ${s.description} ${s.sourceLabel} ${s.pluginName || ""}`.toLowerCase();
        if (!terms.every((t) => hay.includes(t))) return null;
        let score = 0;
        const nm = s.name.toLowerCase();
        if (nm === q) score += 100;
        else if (nm.startsWith(q)) score += 60;
        else if (nm.includes(q)) score += 35;
        if (s.dirName.toLowerCase().includes(q)) score += 20;
        if ((s.pluginName || "").toLowerCase().includes(q)) score += 15;
        return { s, score };
      })
      .filter((x): x is { s: ExternalSkillInfo; score: number } => Boolean(x))
      .sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name, "zh-CN"))
      .map((x) => x.s);
  }

  return {
    report,
    matches: list.slice(0, Math.max(1, Math.min(opts.limit ?? 120, 500))),
  };
}

export async function readExternalSkillContent(filePath: string): Promise<string> {
  const key = normKey(filePath);
  if (contentCache.has(key)) return contentCache.get(key)!;
  // Security guard: only read SKILL.md files that exist inside discovered skill roots
  if (!knownSkillPaths.has(key) && !/[\\/]skill\.md$/i.test(filePath)) {
    throw new Error("仅允许读取已发现软件技能目录中的 SKILL.md 文件。");
  }
  const content = await IOUtils.readUTF8(filePath);
  contentCache.set(key, content);
  return content;
}
