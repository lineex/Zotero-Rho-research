import { getSettings, PREF_KEYS, setPref } from "../constants";
import {
  chiSquare2x2,
  computeCorrelationMatrix,
  diffTables,
  linearRegression,
  mannWhitneyU,
  parseDelimitedTable,
  profileTable,
  welchTTest,
} from "../core/index";

declare const Zotero: any;
declare const ChromeUtils: any;
declare const Services: any;
declare const IOUtils: any;
declare const PathUtils: any;

export interface ExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  plots: string[];
  outputFiles?: string[];
  variables: Record<string, string>;
}

export interface DetectedBinary {
  path: string;
  version: string;
  label: string;
  kind: "rscript" | "python" | "cli" | "node";
  toolName?: string;
}

export interface RuntimeDiscoveryReport {
  zoteroVersion: string;
  dataDirWritable: boolean;
  builtinJsStats: true;
  rscripts: DetectedBinary[];
  pythons: DetectedBinary[];
  cliAgents: DetectedBinary[];
  node: DetectedBinary | null;
  rscript: { available: boolean; path: string; version?: string };
  python: { available: boolean; path: string; version?: string };
  agy: { available: boolean; path: string; version?: string };
  codex: { available: boolean; path: string; version?: string };
  cliAgent: { available: boolean; path: string; version?: string; toolName?: string };
}

export type RequirementsReport = RuntimeDiscoveryReport;

let activeSubprocess: any = null;
let cachedDiscovery: RuntimeDiscoveryReport | null = null;

function envGet(name: string): string {
  try {
    return String(Services.env.get(name) || "");
  } catch {
    return "";
  }
}

function normPathKey(p: string): string {
  const s = String(p || "").trim();
  return Zotero?.isWin ? s.replace(/\//g, "\\").toLowerCase() : s;
}

async function isRealExecutableFile(p: string): Promise<boolean> {
  if (!p) return false;
  try {
    if (Zotero?.isWin && /\\microsoft\\windowsapps\\python/i.test(p)) return false;
    if (!(await IOUtils.exists(p))) return false;
    const st = await IOUtils.stat(p);
    if (st.type !== "regular") return false;
    // Exclude 0-byte Windows Store app execution aliases
    if (Zotero?.isWin && /\.exe$/i.test(p) && Number(st.size || 0) < 4096) return false;
    return true;
  } catch {
    return false;
  }
}

async function listDirSafe(dir: string): Promise<string[]> {
  try {
    if (!(await IOUtils.exists(dir))) return [];
    return ((await IOUtils.getChildren(dir)) || []).map(String);
  } catch {
    return [];
  }
}

function splitPathEnv(): string[] {
  const raw = envGet("PATH");
  const sep = Zotero?.isWin ? ";" : ":";
  return raw
    .split(sep)
    .map((s) => s.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);
}

function compareVersionDesc(a: string, b: string): number {
  const nums = (s: string) => (s.match(/\d+/g) || []).map((n) => Number(n));
  const av = nums(a);
  const bv = nums(b);
  const len = Math.max(av.length, bv.length);
  for (let i = 0; i < len; i++) {
    const diff = (bv[i] || 0) - (av[i] || 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

function quoteCmdArg(arg: string): string {
  if (/^[A-Za-z0-9_./:\\=-]+$/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '""')}"`;
}

async function drainPipe(
  pipe: any,
  maxBytes = 512 * 1024,
  onChunk?: (chunk: string, full: string) => void,
): Promise<string> {
  if (!pipe?.readString) return "";
  let out = "";
  try {
    while (true) {
      const chunk = await pipe.readString();
      if (!chunk) break;
      if (out.length < maxBytes) {
        const piece = chunk.slice(0, maxBytes - out.length);
        out += piece;
        if (onChunk && piece) {
          try {
            onChunk(piece, out);
          } catch {
            // ignore UI callback errors
          }
        }
      }
    }
  } catch {
    // EOF
  }
  return out;
}

function buildUtf8Env(extraPathDirs: string[] = []): Record<string, string> {
  const extra: Record<string, string> = {
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
    NO_COLOR: "1",
    FORCE_COLOR: "0",
  };
  const extraDirs = extraPathDirs.filter(Boolean);
  if (extraDirs.length) {
    const curPath = envGet("PATH");
    const sep = Zotero?.isWin ? ";" : ":";
    extra.PATH = [...extraDirs, curPath].filter(Boolean).join(sep);
  }
  return extra;
}

async function execSubprocessRaw(
  command: string,
  args: string[],
  workdir?: string,
  opts: {
    timeoutMs?: number;
    trackActive?: boolean;
    env?: Record<string, string>;
    stdinText?: string;
    extraPathDirs?: string[];
    onStdoutChunk?: (chunk: string, full: string) => void;
    onStderrChunk?: (chunk: string, full: string) => void;
  } = {},
): Promise<{ stdout: string; stderr: string; exitCode: number; durationMs: number }> {
  const start = Date.now();
  const { Subprocess } = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");

  let realCmd = command;
  let realArgs = [...args];

  if (Zotero?.isWin) {
    const sysRoot = envGet("SystemRoot") || "C:\\Windows";
    if (/\.(cmd|bat)$/i.test(command)) {
      realCmd = PathUtils.join(sysRoot, "System32", "cmd.exe");
      const line = [quoteCmdArg(command), ...args.map(quoteCmdArg)].join(" ");
      realArgs = ["/d", "/s", "/c", line];
    } else if (/\.ps1$/i.test(command)) {
      realCmd = PathUtils.join(sysRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      realArgs = [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        command,
        ...args,
      ];
    }
  }

  let validWorkdir: string | undefined;
  if (workdir) {
    try {
      if (await IOUtils.exists(workdir)) validWorkdir = workdir;
    } catch {
      validWorkdir = undefined;
    }
  }

  const proc = await Subprocess.call({
    command: realCmd,
    arguments: realArgs,
    ...(validWorkdir ? { workdir: validWorkdir } : {}),
    environmentAppend: true,
    environment: { ...buildUtf8Env(opts.extraPathDirs), ...(opts.env || {}) },
    ...(opts.stdinText !== undefined ? { stdin: "pipe" } : {}),
    stdout: "pipe",
    stderr: "pipe",
  });

  if (opts.trackActive) activeSubprocess = proc;
  let timer: any = null;
  if (opts.timeoutMs && opts.timeoutMs > 0) {
    timer = setTimeout(() => {
      try {
        void proc.kill(500);
      } catch {}
    }, opts.timeoutMs);
  }

  try {
    const stdinPromise =
      opts.stdinText !== undefined && proc.stdin
        ? (async () => {
            try {
              await proc.stdin.write(opts.stdinText);
              await proc.stdin.close();
            } catch {
              // ignore broken pipe if process exited early
            }
          })()
        : Promise.resolve();

    const [stdout, stderr, exit] = await Promise.all([
      drainPipe(proc.stdout, 512 * 1024, opts.onStdoutChunk),
      drainPipe(proc.stderr, 512 * 1024, opts.onStderrChunk),
      proc.wait(),
      stdinPromise,
    ]);
    return {
      stdout,
      stderr,
      exitCode: Number(exit?.exitCode ?? -1),
      durationMs: Date.now() - start,
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (opts.trackActive && activeSubprocess === proc) activeSubprocess = null;
  }
}

async function probeVersion(exePath: string, args = ["--version"]): Promise<string> {
  try {
    const res = await execSubprocessRaw(exePath, args, undefined, { timeoutMs: 3500 });
    const text = `${res.stdout}\n${res.stderr}`.trim();
    const firstLine = text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
    const m = firstLine.match(/(\d+\.\d+(?:\.\d+)?)/);
    return m ? m[1] : firstLine.slice(0, 40);
  } catch {
    return "";
  }
}

async function collectRscriptCandidates(): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = async (p: string) => {
    if (!p) return;
    const key = normPathKey(p);
    if (seen.has(key)) return;
    if (await isRealExecutableFile(p)) {
      seen.add(key);
      out.push(p);
    }
  };

  const cfg = getSettings().rscriptPath;
  if (cfg) await add(cfg);

  const exeNames = Zotero?.isWin ? ["Rscript.exe"] : ["Rscript"];
  for (const dir of splitPathEnv()) {
    for (const n of exeNames) await add(PathUtils.join(dir, n));
  }

  if (Zotero?.isWin) {
    const localApp = envGet("LOCALAPPDATA");
    const userHome = envGet("USERPROFILE");
    const bases = [
      "C:\\Program Files\\R",
      "D:\\Program Files\\R",
      "E:\\Program Files\\R",
      "C:\\R",
      "D:\\R",
      "E:\\R",
      "F:\\R",
      ...(localApp ? [PathUtils.join(localApp, "Programs", "R")] : []),
    ];
    for (const base of bases) {
      const kids = (await listDirSafe(base)).sort(compareVersionDesc);
      for (const k of kids) {
        await add(PathUtils.join(k, "bin", "x64", "Rscript.exe"));
        await add(PathUtils.join(k, "bin", "Rscript.exe"));
      }
      await add(PathUtils.join(base, "bin", "Rscript.exe"));
    }
    if (userHome) {
      await add(PathUtils.join(userHome, "scoop", "apps", "r", "current", "bin", "Rscript.exe"));
      await add(PathUtils.join(userHome, "miniconda3", "Library", "bin", "Rscript.exe"));
      await add(PathUtils.join(userHome, "anaconda3", "Library", "bin", "Rscript.exe"));
    }
    // Check Windows Registry for R-core install path
    try {
      const regExe = PathUtils.join(envGet("SystemRoot") || "C:\\Windows", "System32", "reg.exe");
      for (const hive of ["HKLM\\SOFTWARE\\R-core\\R", "HKCU\\SOFTWARE\\R-core\\R"]) {
        const res = await execSubprocessRaw(regExe, ["query", hive, "/v", "InstallPath"], undefined, { timeoutMs: 2500 });
        const m = res.stdout.match(/InstallPath\s+REG_SZ\s+(.+)/i);
        if (m?.[1]) {
          const dir = m[1].trim();
          await add(PathUtils.join(dir, "bin", "x64", "Rscript.exe"));
          await add(PathUtils.join(dir, "bin", "Rscript.exe"));
        }
      }
    } catch {
      // ignore registry failure
    }
  } else {
    for (const p of [
      "/opt/homebrew/bin/Rscript",
      "/usr/local/bin/Rscript",
      "/usr/bin/Rscript",
      "/Library/Frameworks/R.framework/Resources/bin/Rscript",
    ]) {
      await add(p);
    }
  }

  return out;
}

async function collectPythonCandidates(): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = async (p: string) => {
    if (!p) return;
    const key = normPathKey(p);
    if (seen.has(key)) return;
    if (await isRealExecutableFile(p)) {
      seen.add(key);
      out.push(p);
    }
  };

  const cfg = getSettings().pythonPath;
  if (cfg) await add(cfg);

  const exeNames = Zotero?.isWin ? ["python.exe", "python3.exe"] : ["python3", "python"];
  for (const dir of splitPathEnv()) {
    for (const n of exeNames) await add(PathUtils.join(dir, n));
  }

  if (Zotero?.isWin) {
    const localApp = envGet("LOCALAPPDATA");
    const appData = envGet("APPDATA");
    const userHome = envGet("USERPROFILE");

    // Direct C:\Python314, D:\Python312, etc.
    for (const drive of ["C:\\", "D:\\", "E:\\"]) {
      const rootKids = (await listDirSafe(drive)).filter((k) => /\\python\d*/i.test(k)).sort(compareVersionDesc);
      for (const k of rootKids) await add(PathUtils.join(k, "python.exe"));
    }

    // %LOCALAPPDATA%\Programs\Python\Python312\python.exe
    if (localApp) {
      const pyDir = PathUtils.join(localApp, "Programs", "Python");
      for (const k of (await listDirSafe(pyDir)).sort(compareVersionDesc)) {
        await add(PathUtils.join(k, "python.exe"));
      }
    }

    // Conda / Miniconda / Anaconda / Miniforge / Mambaforge
    const condaRoots = [
      ...(userHome
        ? [
            PathUtils.join(userHome, "miniconda3"),
            PathUtils.join(userHome, "anaconda3"),
            PathUtils.join(userHome, "miniforge3"),
            PathUtils.join(userHome, "mambaforge"),
          ]
        : []),
      "C:\\ProgramData\\miniconda3",
      "C:\\ProgramData\\anaconda3",
      "D:\\miniconda3",
      "D:\\anaconda3",
    ];
    for (const cr of condaRoots) {
      await add(PathUtils.join(cr, "python.exe"));
      for (const envDir of await listDirSafe(PathUtils.join(cr, "envs"))) {
        await add(PathUtils.join(envDir, "python.exe"));
      }
    }

    // Parse ~/.conda/environments.txt
    if (userHome) {
      try {
        const envTxt = PathUtils.join(userHome, ".conda", "environments.txt");
        if (await IOUtils.exists(envTxt)) {
          const lines = (await IOUtils.readUTF8(envTxt)).split(/\r?\n/).map((l: string) => l.trim()).filter(Boolean);
          for (const dir of lines) await add(PathUtils.join(dir, "python.exe"));
        }
      } catch {
        // ignore
      }
      // pyenv-win
      for (const v of (await listDirSafe(PathUtils.join(userHome, ".pyenv", "pyenv-win", "versions"))).sort(compareVersionDesc)) {
        await add(PathUtils.join(v, "python.exe"));
      }
    }

    // uv managed pythons
    if (appData) {
      for (const v of (await listDirSafe(PathUtils.join(appData, "uv", "python"))).sort(compareVersionDesc)) {
        await add(PathUtils.join(v, "python.exe"));
      }
    }
  } else {
    const home = envGet("HOME");
    for (const p of [
      "/opt/homebrew/bin/python3",
      "/usr/local/bin/python3",
      "/usr/bin/python3",
      ...(home
        ? [
            PathUtils.join(home, "miniconda3", "bin", "python"),
            PathUtils.join(home, "anaconda3", "bin", "python"),
            PathUtils.join(home, ".pyenv", "shims", "python3"),
          ]
        : []),
    ]) {
      await add(p);
    }
  }

  return out;
}

async function collectCliCandidates(): Promise<{ cliAgents: DetectedBinary[]; node: DetectedBinary | null }> {
  const dirs = new Set<string>(splitPathEnv());
  const appData = envGet("APPDATA");
  const localApp = envGet("LOCALAPPDATA");
  const userHome = envGet("USERPROFILE") || envGet("HOME");

  if (Zotero?.isWin) {
    if (userHome) {
      dirs.add(PathUtils.join(userHome, ".gemini", "bin"));
      dirs.add(PathUtils.join(userHome, ".local", "bin"));
      dirs.add(PathUtils.join(userHome, ".cargo", "bin"));
      dirs.add(PathUtils.join(userHome, "scoop", "shims"));
    }
    if (localApp) {
      dirs.add(PathUtils.join(localApp, "Programs", "Antigravity"));
      dirs.add(PathUtils.join(localApp, "Programs", "Antigravity", "bin"));
      dirs.add(PathUtils.join(localApp, "Programs", "Antigravity", "resources", "app", "bin"));
      dirs.add(PathUtils.join(localApp, "Antigravity", "bin"));
    }
    if (appData) dirs.add(PathUtils.join(appData, "npm"));
    dirs.add("C:\\Program Files\\nodejs");
    dirs.add("D:\\program\\nodejs");
  } else {
    if (userHome) {
      dirs.add(PathUtils.join(userHome, ".gemini", "bin"));
      dirs.add(PathUtils.join(userHome, ".local", "bin"));
      dirs.add(PathUtils.join(userHome, ".cargo", "bin"));
    }
    dirs.add("/Applications/Antigravity.app/Contents/Resources/app/bin");
    dirs.add("/opt/homebrew/bin");
    dirs.add("/usr/local/bin");
  }

  // Native direct binary overrides on Windows (avoids cmd.exe / PowerShell shim escaping & stdin drops!)
  const directPreferredByTool: Record<string, string[]> = {
    antigravity: Zotero?.isWin
      ? [
          ...(userHome ? [PathUtils.join(userHome, ".gemini", "bin", "agy.exe")] : []),
          ...(localApp
            ? [
                PathUtils.join(localApp, "Programs", "Antigravity", "bin", "agy.exe"),
                PathUtils.join(localApp, "Programs", "Antigravity", "resources", "app", "bin", "agy.exe"),
              ]
            : []),
        ]
      : [
          ...(userHome ? [PathUtils.join(userHome, ".gemini", "bin", "agy")] : []),
          "/Applications/Antigravity.app/Contents/Resources/app/bin/agy",
        ],
    codex: Zotero?.isWin
      ? [
          ...(appData
            ? [
                PathUtils.join(appData, "npm", "node_modules", "@openai", "codex", "node_modules", "@openai", "codex-win32-x64", "vendor", "x86_64-pc-windows-msvc", "bin", "codex.exe"),
                PathUtils.join(appData, "npm", "node_modules", "@openai", "codex", "node_modules", "@openai", "codex-win32-arm64", "vendor", "aarch64-pc-windows-msvc", "bin", "codex.exe"),
                PathUtils.join(appData, "npm", "node_modules", "@openai", "codex", "vendor", "x86_64-pc-windows-msvc", "codex", "codex.exe"),
              ]
            : []),
          ...(userHome
            ? [
                PathUtils.join(userHome, ".codex", ".sandbox-bin", "codex.exe"),
                PathUtils.join(userHome, ".cargo", "bin", "codex.exe"),
              ]
            : []),
        ]
      : [],
    claude: Zotero?.isWin && appData
      ? [PathUtils.join(appData, "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe")]
      : [],
  };

  const tools: Array<{ toolName: string; label: string; winNames: string[]; unixNames: string[] }> = [
    { toolName: "antigravity", label: "Antigravity CLI (agy)", winNames: ["agy.exe", "agy.cmd", "antigravity.exe"], unixNames: ["agy", "antigravity"] },
    { toolName: "codex", label: "Codex CLI", winNames: ["codex.exe", "codex.cmd", "codex.ps1"], unixNames: ["codex"] },
    { toolName: "claude", label: "Claude Code CLI", winNames: ["claude.exe", "claude.cmd", "claude.ps1"], unixNames: ["claude"] },
    { toolName: "gemini", label: "Gemini CLI", winNames: ["gemini.exe", "gemini.cmd", "gemini.ps1"], unixNames: ["gemini"] },
    { toolName: "opencode", label: "OpenCode CLI", winNames: ["opencode.exe", "opencode.cmd"], unixNames: ["opencode"] },
  ];

  const cliAgents: DetectedBinary[] = [];
  const seenPath = new Set<string>();
  const cfg = getSettings();

  const registerConfigured = async (p: string, toolName: string, label: string) => {
    if (!p || !(await isRealExecutableFile(p))) return;
    const key = normPathKey(p);
    if (seenPath.has(key)) return;
    seenPath.add(key);
    cliAgents.push({ path: p, version: "", label, kind: "cli", toolName });
  };

  await registerConfigured(cfg.agyPath, "antigravity", "Antigravity CLI (agy)");
  await registerConfigured(cfg.codexPath, "codex", "Codex CLI");
  if (cfg.cliAgentCmd) {
    const lower = cfg.cliAgentCmd.toLowerCase();
    const tn = lower.includes("agy") || lower.includes("antigravity")
      ? "antigravity"
      : lower.includes("codex")
        ? "codex"
        : lower.includes("claude")
          ? "claude"
          : lower.includes("gemini")
            ? "gemini"
            : "custom";
    await registerConfigured(cfg.cliAgentCmd, tn, `已配置 CLI (${tn})`);
  }

  for (const t of tools) {
    let foundPath = "";
    for (const pref of directPreferredByTool[t.toolName] || []) {
      if (await isRealExecutableFile(pref)) {
        foundPath = pref;
        break;
      }
    }
    if (!foundPath) {
      const names = Zotero?.isWin ? t.winNames : t.unixNames;
      for (const dir of dirs) {
        for (const n of names) {
          const cand = PathUtils.join(dir, n);
          if (await isRealExecutableFile(cand)) {
            foundPath = cand;
            break;
          }
        }
        if (foundPath) break;
      }
    }
    if (foundPath && !seenPath.has(normPathKey(foundPath))) {
      seenPath.add(normPathKey(foundPath));
      cliAgents.push({ path: foundPath, version: "", label: t.label, kind: "cli", toolName: t.toolName });
    }
  }

  let node: DetectedBinary | null = null;
  const nodeNames = Zotero?.isWin ? ["node.exe"] : ["node"];
  for (const dir of dirs) {
    for (const n of nodeNames) {
      const cand = PathUtils.join(dir, n);
      if (await isRealExecutableFile(cand)) {
        node = { path: cand, version: await probeVersion(cand, ["-v"]), label: "Node.js", kind: "node", toolName: "node" };
        break;
      }
    }
    if (node) break;
  }

  return { cliAgents, node };
}

export async function discoverRuntimes(opts: { force?: boolean; probeVersions?: boolean } = {}): Promise<RuntimeDiscoveryReport> {
  if (cachedDiscovery && !opts.force) return cachedDiscovery;

  const [rPaths, pyPaths, cliBundle] = await Promise.all([
    collectRscriptCandidates(),
    collectPythonCandidates(),
    collectCliCandidates(),
  ]);

  const doProbe = opts.probeVersions !== false;
  const rscripts: DetectedBinary[] = [];
  for (const p of rPaths.slice(0, 8)) {
    const ver = doProbe ? await probeVersion(p, ["--version"]) : "";
    const tag = p.match(/R-(\d+\.\d+\.\d+)/i)?.[1] || ver;
    rscripts.push({ path: p, version: ver || tag, label: tag ? `R ${tag}` : "Rscript", kind: "rscript" });
  }
  rscripts.sort((a, b) => compareVersionDesc(a.version || a.path, b.version || b.path));

  const pythons: DetectedBinary[] = [];
  for (const p of pyPaths.slice(0, 10)) {
    const ver = doProbe ? await probeVersion(p, ["--version"]) : "";
    const isConda = /conda|mamba|miniforge/i.test(p);
    const label = `${isConda ? "Conda " : ""}Python${ver ? ` ${ver}` : ""}`;
    pythons.push({ path: p, version: ver, label, kind: "python" });
  }

  let dataWritable = false;
  try {
    dataWritable = await IOUtils.exists(String(Zotero.DataDirectory?.dir || ""));
  } catch {
    dataWritable = false;
  }

  const cfg = getSettings();
  if (doProbe) {
    for (const cli of cliBundle.cliAgents) {
      if ((cli.toolName === "antigravity" || cli.toolName === "codex") && !cli.version) {
        cli.version = await probeVersion(cli.path, ["--version"]);
      }
    }
  }
  const topR = (cfg.rscriptPath && rscripts.find((x) => normPathKey(x.path) === normPathKey(cfg.rscriptPath))) || rscripts[0];
  const topPy = (cfg.pythonPath && pythons.find((x) => normPathKey(x.path) === normPathKey(cfg.pythonPath))) || pythons[0];
  const topAgy =
    (cfg.agyPath && cliBundle.cliAgents.find((x) => normPathKey(x.path) === normPathKey(cfg.agyPath))) ||
    cliBundle.cliAgents.find((x) => x.toolName === "antigravity");
  const topCodex =
    (cfg.codexPath && cliBundle.cliAgents.find((x) => normPathKey(x.path) === normPathKey(cfg.codexPath))) ||
    cliBundle.cliAgents.find((x) => x.toolName === "codex");
  const topCli =
    (cfg.cliAgentCmd && cliBundle.cliAgents.find((x) => normPathKey(x.path) === normPathKey(cfg.cliAgentCmd))) ||
    topAgy ||
    topCodex ||
    cliBundle.cliAgents[0];

  const report: RuntimeDiscoveryReport = {
    zoteroVersion: String(Zotero.version || ""),
    dataDirWritable: dataWritable,
    builtinJsStats: true,
    rscripts,
    pythons,
    cliAgents: cliBundle.cliAgents,
    node: cliBundle.node,
    rscript: { available: Boolean(topR), path: topR?.path || "", version: topR?.version },
    python: { available: Boolean(topPy), path: topPy?.path || "", version: topPy?.version },
    agy: { available: Boolean(topAgy), path: topAgy?.path || "", version: topAgy?.version },
    codex: { available: Boolean(topCodex), path: topCodex?.path || "", version: topCodex?.version },
    cliAgent: { available: Boolean(topCli), path: topCli?.path || "", version: topCli?.version, toolName: topCli?.toolName },
  };
  cachedDiscovery = report;
  return report;
}

/**
 * Automatically finds Rscript, Python, Antigravity (agy), Codex, and other CLI agents on the machine
 * and fills any empty preference fields (or overwrites if overwriteExisting=true).
 */
export async function autoConfigureRuntimes(overwriteExisting = false): Promise<RuntimeDiscoveryReport> {
  const report = await discoverRuntimes({ force: true, probeVersions: true });
  const cfg = getSettings();
  if (report.rscript.available && (overwriteExisting || !cfg.rscriptPath || !(await isRealExecutableFile(cfg.rscriptPath)))) {
    setPref(PREF_KEYS.rscriptPath, report.rscript.path);
  }
  if (report.python.available && (overwriteExisting || !cfg.pythonPath || !(await isRealExecutableFile(cfg.pythonPath)))) {
    setPref(PREF_KEYS.pythonPath, report.python.path);
  }
  if (report.agy.available && (overwriteExisting || !cfg.agyPath || !(await isRealExecutableFile(cfg.agyPath)))) {
    setPref(PREF_KEYS.agyPath, report.agy.path);
  }
  if (report.codex.available && (overwriteExisting || !cfg.codexPath || !(await isRealExecutableFile(cfg.codexPath)))) {
    setPref(PREF_KEYS.codexPath, report.codex.path);
  }
  if (report.cliAgent.available && (overwriteExisting || !cfg.cliAgentCmd || !(await isRealExecutableFile(cfg.cliAgentCmd)))) {
    setPref(PREF_KEYS.cliAgentCmd, report.cliAgent.path);
  }
  return report;
}

export async function checkRequirements(): Promise<RequirementsReport> {
  return discoverRuntimes({ force: true, probeVersions: true });
}

export async function interruptActiveExecution(): Promise<void> {
  if (!activeSubprocess) return;
  try {
    await activeSubprocess.kill(1500);
  } catch {
    // ignore
  }
  activeSubprocess = null;
}

/**
 * Tier 1 (Zero External Dependencies): Built-in JavaScript statistical & data notebook engine.
 */
export async function runBuiltinJsCell(
  code: string,
  context: {
    papers: any[];
    files?: string[];
    readText?: (relPath: string) => Promise<string>;
    writeText?: (relPath: string, content: string) => Promise<void>;
  },
): Promise<ExecutionResult> {
  const start = Date.now();
  const logs: string[] = [];
  const variables: Record<string, string> = {};
  const createdPlots: string[] = [];
  const createdOutputFiles: string[] = [];
  const print = (...args: any[]) => {
    logs.push(
      args
        .map((a) => (typeof a === "string" ? a : JSON.stringify(a, null, 2)))
        .join(" "),
    );
  };
  const setVar = (name: string, val: unknown) => {
    variables[name] = typeof val === "string" ? val : JSON.stringify(val);
  };
  const mean = (arr: number[]) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : NaN);
  const sd = (arr: number[]) => {
    if (arr.length < 2) return NaN;
    const m = mean(arr);
    return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length - 1));
  };
  const median = (arr: number[]) => {
    if (!arr.length) return NaN;
    const s = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  };
  const writeFile = async (rel: string, content: string) => {
    if (!context.writeText) throw new Error("当前运行上下文不支持写入文件。");
    await context.writeText(rel, String(content ?? ""));
    if (/\.(svg|png|jpg|jpeg|webp)$/i.test(rel)) createdPlots.push(rel);
    else if (/\.(csv|tsv|html|htm|md|docx|pdf|json|txt)$/i.test(rel)) createdOutputFiles.push(rel);
  };

  try {
    const fn = new Function(
      "print",
      "setVar",
      "parseCSV",
      "profile",
      "cor",
      "ttest",
      "mannWhitneyU",
      "chiSquare2x2",
      "linearRegression",
      "diffCSV",
      "mean",
      "sd",
      "median",
      "papers",
      "files",
      "readFile",
      "writeFile",
      `"use strict"; return (async () => {\n${code}\n})();`,
    );
    const result = await fn(
      print,
      setVar,
      parseDelimitedTable,
      profileTable,
      computeCorrelationMatrix,
      welchTTest,
      mannWhitneyU,
      chiSquare2x2,
      linearRegression,
      diffTables,
      mean,
      sd,
      median,
      context.papers,
      context.files || [],
      async (rel: string) => (context.readText ? context.readText(rel) : ""),
      writeFile,
    );
    if (result !== undefined) {
      print(result);
    }
    return {
      stdout: logs.join("\n"),
      stderr: "",
      exitCode: 0,
      durationMs: Date.now() - start,
      plots: createdPlots,
      outputFiles: createdOutputFiles,
      variables,
    };
  } catch (err: any) {
    return {
      stdout: logs.join("\n"),
      stderr: String(err?.stack || err?.message || err),
      exitCode: 1,
      durationMs: Date.now() - start,
      plots: createdPlots,
      outputFiles: createdOutputFiles,
      variables,
    };
  }
}

async function snapshotProjectOutputs(rootDir: string): Promise<{ images: Map<string, number>; outputs: Map<string, number> }> {
  const images = new Map<string, number>();
  const outputs = new Map<string, number>();
  const scan = async (absDir: string, prefix: string) => {
    for (const k of await listDirSafe(absDir)) {
      const name = PathUtils.filename(k);
      if (!name || name.startsWith(".")) continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      const isImg = /\.(png|svg|jpg|jpeg|webp)$/i.test(name);
      const isOut = /\.(csv|tsv|html|htm|md|docx|pdf|json|txt)$/i.test(name);
      if (!isImg && !isOut) continue;
      try {
        const st = await IOUtils.stat(k);
        const mtime = Number(st.lastModified || 0);
        if (isImg) images.set(rel, mtime);
        else outputs.set(rel, mtime);
      } catch {}
    }
  };
  await scan(rootDir, "");
  for (const sub of ["figures", "results", "data", "tables", "output", "outputs"]) {
    await scan(PathUtils.join(rootDir, sub), sub);
  }
  return { images, outputs };
}

/** Tier 2: Execute R or Python cell directly via auto-discovered local interpreter + plot & output table capture. */
export async function runLocalKernelCell(
  lang: "r" | "python",
  code: string,
  projectRoot: string,
): Promise<ExecutionResult> {
  const report = await discoverRuntimes({ force: false, probeVersions: false });
  let exe = lang === "r" ? report.rscript.path : report.python.path;
  if (!exe || !(await isRealExecutableFile(exe))) {
    const fresh = await autoConfigureRuntimes(false);
    exe = lang === "r" ? fresh.rscript.path : fresh.python.path;
  }
  if (!exe) {
    return {
      stdout: "",
      stderr:
        lang === "r"
          ? "未自动找到本机 Rscript。可点击「自动寻找路径」或在首选项中指定 Rscript.exe，或先切换内置 JS 统计引擎。"
          : "未自动找到本机 Python。可点击「自动寻找路径」或在首选项中指定 python.exe，或先切换内置 JS 统计引擎。",
      exitCode: 127,
      durationMs: 0,
      plots: [],
      outputFiles: [],
      variables: {},
    };
  }

  await IOUtils.makeDirectory(projectRoot, { ignoreExisting: true, createAncestors: true });
  await IOUtils.makeDirectory(PathUtils.join(projectRoot, "figures"), { ignoreExisting: true, createAncestors: true });
  const beforeSnap = await snapshotProjectOutputs(projectRoot);
  const stamp = Date.now();
  const tmpFile = PathUtils.join(projectRoot, `.rho_cell_${stamp}.${lang === "r" ? "R" : "py"}`);
  const varMarker = "__RHO_VARS__:";

  const wrapped =
    lang === "r"
      ? `options(encoding = "UTF-8")
.rho_plot_file <- file.path("figures", "r_plot_${stamp}_%02d.png")
grDevices::png(filename = .rho_plot_file, width = 960, height = 620, res = 120)
.rho_err <- NULL
tryCatch({
${code}
}, error = function(e) { .rho_err <<- conditionMessage(e) })
try(grDevices::dev.off(), silent = TRUE)
# Remove empty unplotted png if nothing was drawn
.rho_first <- file.path("figures", "r_plot_${stamp}_01.png")
if (file.exists(.rho_first) && file.info(.rho_first)$size < 1600) unlink(.rho_first)
if (!is.null(.rho_err)) { message(.rho_err); quit(status = 1) }
.rho_vars <- ls()
.rho_desc <- function(nm) {
  obj <- get(nm)
  if (is.data.frame(obj)) return(paste0(nm, "=data.frame(", nrow(obj), "x", ncol(obj), ": ", paste(head(names(obj), 6), collapse=","), ")"))
  if (is.matrix(obj)) return(paste0(nm, "=matrix(", nrow(obj), "x", ncol(obj), ")"))
  if (is.numeric(obj) && length(obj) == 1) return(paste0(nm, "=", signif(obj, 5)))
  paste0(nm, "=", paste(class(obj), collapse="/"), if (length(obj) > 1) paste0("[", length(obj), "]") else "")
}
cat("\\n${varMarker}", paste(vapply(.rho_vars, .rho_desc, character(1)), collapse="; "), "\\n", sep="")
`
      : `# -*- coding: utf-8 -*-
import os as _rho_os, json as _rj
_plt = None
_rho_fig_i = [0]
try:
    import matplotlib as _mpl
    _mpl.use("Agg")
    import matplotlib.pyplot as _plt
    def _rho_save_show(*a, **kw):
        for _fn in list(_plt.get_fignums()):
            _rho_fig_i[0] += 1
            _p = _rho_os.path.join("figures", f"py_plot_${stamp}_{_rho_fig_i[0]:02d}.png")
            _plt.figure(_fn).savefig(_p, dpi=130, bbox_inches="tight")
        _plt.close("all")
    _plt.show = _rho_save_show
except Exception:
    pass

${code}

try:
    if _plt is not None and _plt.get_fignums():
        _plt.show()
except Exception:
    pass

def _rho_fmt_v(v):
    t = type(v).__name__
    if hasattr(v, "shape") and hasattr(v, "columns"):
        cols = ",".join(str(c) for c in list(v.columns)[:6])
        return f"{t}({v.shape[0]}x{v.shape[1]}: {cols})"
    if hasattr(v, "shape"):
        return f"{t}{tuple(v.shape)}"
    if isinstance(v, (int, float, bool)):
        return repr(v)
    if isinstance(v, str):
        return repr(v[:48])
    if isinstance(v, (list, tuple, dict, set)):
        return f"{t}(len={len(v)})"
    return t

_rv = {k: _rho_fmt_v(v) for k, v in list(globals().items()) if not k.startswith('_') and k not in ('json',)}
print("\\n${varMarker}" + _rj.dumps(_rv, ensure_ascii=False))
`;

  await IOUtils.writeUTF8(tmpFile, wrapped);
  try {
    const args = lang === "r" ? ["--vanilla", tmpFile] : [tmpFile];
    const res = await execSubprocessRaw(exe, args, projectRoot, { trackActive: true, timeoutMs: 180000 });
    const afterSnap = await snapshotProjectOutputs(projectRoot);
    const plots: string[] = [];
    for (const [rel, mtime] of afterSnap.images) {
      if (!beforeSnap.images.has(rel) || beforeSnap.images.get(rel) !== mtime) {
        plots.push(rel);
      }
    }
    const outputFiles: string[] = [];
    for (const [rel, mtime] of afterSnap.outputs) {
      if (!beforeSnap.outputs.has(rel) || beforeSnap.outputs.get(rel) !== mtime) {
        outputFiles.push(rel);
      }
    }
    const variables: Record<string, string> = {};
    let cleanStdout = res.stdout;
    const idx = res.stdout.lastIndexOf(varMarker);
    if (idx >= 0) {
      const tail = res.stdout.slice(idx + varMarker.length).trim();
      cleanStdout = res.stdout.slice(0, idx).trimEnd();
      if (lang === "python") {
        try {
          Object.assign(variables, JSON.parse(tail));
        } catch {}
      } else {
        for (const pair of tail.split("; ")) {
          const eq = pair.indexOf("=");
          if (eq > 0) variables[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
        }
      }
    }
    return { ...res, stdout: cleanStdout, plots, outputFiles, variables };
  } finally {
    try {
      await IOUtils.remove(tmpFile, { ignoreAbsent: true });
    } catch {}
  }
}

/** Confined UTF-8 project command runner (console). */
export async function runConsoleCommand(commandLine: string, projectRoot: string): Promise<ExecutionResult> {
  const trimmed = String(commandLine || "").trim();
  if (!trimmed) {
    return { stdout: "", stderr: "命令为空。", exitCode: 1, durationMs: 0, plots: [], variables: {} };
  }
  await IOUtils.makeDirectory(projectRoot, { ignoreExisting: true, createAncestors: true });
  if (Zotero?.isWin) {
    const ps = PathUtils.join(envGet("SystemRoot") || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const utf8Cmd = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8; ${trimmed}`;
    const res = await execSubprocessRaw(ps, ["-NoProfile", "-Command", utf8Cmd], projectRoot, { trackActive: true, timeoutMs: 120000 });
    return { ...res, plots: [], variables: {} };
  }
  const res = await execSubprocessRaw("/bin/sh", ["-c", trimmed], projectRoot, { trackActive: true, timeoutMs: 120000 });
  return { ...res, plots: [], variables: {} };
}

export interface CliAgentTurnOptions {
  engine?: "antigravity" | "codex" | "claude" | "gemini" | "auto";
  explicitPath?: string;
  userPrompt?: string;
  attachedDirs?: string[];
  agyMode?: "auto" | "accept-edits" | "plan";
  agyModel?: string;
  codexSandbox?: "workspace-write" | "read-only";
  onStreamDelta?: (delta: string, full: string) => void;
}

function getExtraRuntimePathDirs(report: RuntimeDiscoveryReport): string[] {
  const dirs = new Set<string>();
  const addParent = (p?: string) => {
    if (!p) return;
    try {
      const parent = PathUtils.parent(p);
      if (parent) dirs.add(parent);
    } catch {}
  };
  addParent(report.node?.path);
  addParent(report.agy.path);
  addParent(report.codex.path);
  addParent(report.rscript.path);
  addParent(report.python.path);
  const appData = envGet("APPDATA");
  const home = envGet("USERPROFILE") || envGet("HOME");
  if (appData && Zotero?.isWin) dirs.add(PathUtils.join(appData, "npm"));
  if (home) dirs.add(PathUtils.join(home, ".gemini", "bin"));
  return [...dirs];
}

/** Direct native Antigravity CLI (`agy`) execution with workspace context, attached dirs, and live stdout streaming. */
export async function runAntigravityTurn(
  fullPrompt: string,
  projectRoot: string,
  opts: CliAgentTurnOptions = {},
): Promise<ExecutionResult> {
  let report = await discoverRuntimes({ force: false, probeVersions: false });
  let exe = opts.explicitPath || getSettings().agyPath || report.agy.path;
  if (!exe || !(await isRealExecutableFile(exe))) {
    report = await autoConfigureRuntimes(false);
    exe = opts.explicitPath || getSettings().agyPath || report.agy.path;
  }
  if (!exe || !(await isRealExecutableFile(exe))) {
    return {
      stdout: "",
      stderr: "未检测到本机 Antigravity CLI（agy.exe）。请确认已安装 Antigravity 或点击「寻路」手动选择 ~/.gemini/bin/agy.exe。",
      exitCode: 127,
      durationMs: 0,
      plots: [],
      variables: {},
    };
  }

  await IOUtils.makeDirectory(projectRoot, { ignoreExisting: true, createAncestors: true });
  const mode = opts.agyMode || getSettings().agyMode || "auto";
  const extraDirs = (opts.attachedDirs || []).filter((d) => d && d !== projectRoot);
  const ctxFile = PathUtils.join(projectRoot, `.rho_agy_context_${Date.now()}.md`);
  let createdCtxFile = false;

  // Use a temporary workspace context file when prompt is long so Windows CreateProcessW never hits 32KB limits
  let promptArg = fullPrompt;
  if (fullPrompt.length > 5500) {
    await IOUtils.writeUTF8(ctxFile, fullPrompt);
    createdCtxFile = true;
    const ctxName = PathUtils.filename(ctxFile);
    const shortUser = (opts.userPrompt || "请根据上下文完成研究任务。").slice(0, 2800);
    promptArg = `请先完整阅读当前项目目录下的 ${ctxName}（其中包含研究目标、Zotero 文献元数据、PDF 摘录及用户挂载的软件 SKILL.md 技能规范），然后严格按规范以简体中文完成以下请求：\n\n${shortUser}`;
  }

  const args: string[] = [
    "--mode",
    mode,
    "--output-format",
    "text",
    "--add-dir",
    projectRoot,
  ];
  for (const d of extraDirs.slice(0, 6)) args.push("--add-dir", d);
  if (opts.agyModel?.trim()) args.push("--model", opts.agyModel.trim());
  args.push("--print", promptArg);

  try {
    const res = await execSubprocessRaw(exe, args, projectRoot, {
      trackActive: true,
      timeoutMs: 240000,
      extraPathDirs: getExtraRuntimePathDirs(report),
      onStdoutChunk: opts.onStreamDelta,
    });
    return { ...res, plots: [], variables: {} };
  } finally {
    if (createdCtxFile) {
      try {
        await IOUtils.remove(ctxFile, { ignoreAbsent: true });
      } catch {}
    }
  }
}

/** Direct native OpenAI Codex CLI (`codex exec`) execution with `--skip-git-repo-check`, lossless UTF-8 stdin, and `-o` clean reply capture. */
export async function runCodexTurn(
  fullPrompt: string,
  projectRoot: string,
  opts: CliAgentTurnOptions = {},
): Promise<ExecutionResult> {
  let report = await discoverRuntimes({ force: false, probeVersions: false });
  let exe = opts.explicitPath || getSettings().codexPath || report.codex.path;
  if (!exe || !(await isRealExecutableFile(exe))) {
    report = await autoConfigureRuntimes(false);
    exe = opts.explicitPath || getSettings().codexPath || report.codex.path;
  }
  if (!exe || !(await isRealExecutableFile(exe))) {
    return {
      stdout: "",
      stderr: "未检测到本机 Codex CLI。请确认已安装 `@openai/codex` 或点击「寻路」选择 codex.exe / codex.cmd。",
      exitCode: 127,
      durationMs: 0,
      plots: [],
      variables: {},
    };
  }

  await IOUtils.makeDirectory(projectRoot, { ignoreExisting: true, createAncestors: true });
  const sandbox = opts.codexSandbox || getSettings().codexSandbox || "workspace-write";
  const extraDirs = (opts.attachedDirs || []).filter((d) => d && d !== projectRoot);
  const outFile = PathUtils.join(projectRoot, `.rho_codex_last_${Date.now()}.md`);

  // If user configured codex.cmd/.ps1 on Windows, unwrap to direct `node.exe codex.js` when possible so stdin pipe is 100% lossless!
  let launchCmd = exe;
  const prefixArgs: string[] = [];
  if (Zotero?.isWin && /\.(cmd|ps1)$/i.test(exe) && report.node?.path) {
    try {
      const jsEntry = PathUtils.join(PathUtils.parent(exe), "node_modules", "@openai", "codex", "bin", "codex.js");
      if (await IOUtils.exists(jsEntry)) {
        launchCmd = report.node.path;
        prefixArgs.push(jsEntry);
      }
    } catch {}
  }

  const args: string[] = [
    ...prefixArgs,
    "exec",
    "--skip-git-repo-check",
    "--color",
    "never",
    "-s",
    sandbox,
    "-C",
    projectRoot,
  ];
  for (const d of extraDirs.slice(0, 6)) args.push("--add-dir", d);
  args.push("-o", outFile, "-");

  try {
    const res = await execSubprocessRaw(launchCmd, args, projectRoot, {
      trackActive: true,
      timeoutMs: 240000,
      stdinText: fullPrompt,
      extraPathDirs: getExtraRuntimePathDirs(report),
      onStdoutChunk: opts.onStreamDelta,
    });

    let finalReply = res.stdout;
    try {
      if (await IOUtils.exists(outFile)) {
        const cleanMsg = (await IOUtils.readUTF8(outFile)).trim();
        if (cleanMsg) finalReply = cleanMsg;
      }
    } catch {}
    return { ...res, stdout: finalReply, plots: [], variables: {} };
  } finally {
    try {
      await IOUtils.remove(outFile, { ignoreAbsent: true });
    } catch {}
  }
}

/** Unified CLI Agent runner supporting Antigravity (agy), Codex, Claude Code, and Gemini CLI. */
export async function runCliAgentTurn(
  prompt: string,
  projectRoot: string,
  explicitPathOrOpts?: string | CliAgentTurnOptions,
): Promise<ExecutionResult> {
  const opts: CliAgentTurnOptions =
    typeof explicitPathOrOpts === "string"
      ? { explicitPath: explicitPathOrOpts }
      : explicitPathOrOpts || {};

  if (opts.engine === "antigravity") return runAntigravityTurn(prompt, projectRoot, opts);
  if (opts.engine === "codex") return runCodexTurn(prompt, projectRoot, opts);

  const report = await discoverRuntimes({ force: false, probeVersions: false });
  const targetByEngine =
    opts.engine === "claude"
      ? report.cliAgents.find((c) => c.toolName === "claude")?.path
      : opts.engine === "gemini"
        ? report.cliAgents.find((c) => c.toolName === "gemini")?.path
        : "";
  const exe = opts.explicitPath || targetByEngine || getSettings().cliAgentCmd || report.cliAgent.path;
  if (!exe || !(await isRealExecutableFile(exe))) {
    return {
      stdout: "",
      stderr: "未检测到本机 CLI 智能体（Antigravity / Codex / Claude Code / Gemini CLI）。可点击「寻路」自动扫描本机路径。",
      exitCode: 127,
      durationMs: 0,
      plots: [],
      variables: {},
    };
  }
  const lower = exe.toLowerCase();
  if (lower.includes("agy") || lower.includes("antigravity")) {
    return runAntigravityTurn(prompt, projectRoot, { ...opts, explicitPath: exe });
  }
  if (lower.includes("codex")) {
    return runCodexTurn(prompt, projectRoot, { ...opts, explicitPath: exe });
  }

  await IOUtils.makeDirectory(projectRoot, { ignoreExisting: true, createAncestors: true });
  const extraPathDirs = getExtraRuntimePathDirs(report);
  if (lower.includes("claude")) {
    const res = await execSubprocessRaw(exe, ["-p"], projectRoot, {
      trackActive: true,
      timeoutMs: 240000,
      stdinText: prompt,
      extraPathDirs,
      onStdoutChunk: opts.onStreamDelta,
    });
    return { ...res, plots: [], variables: {} };
  }
  if (lower.includes("gemini")) {
    let launchCmd = exe;
    const prefixArgs: string[] = [];
    if (Zotero?.isWin && /\.(cmd|ps1)$/i.test(exe) && report.node?.path) {
      try {
        const jsEntry = PathUtils.join(PathUtils.parent(exe), "node_modules", "@google", "gemini-cli", "bundle", "gemini.js");
        if (await IOUtils.exists(jsEntry)) {
          launchCmd = report.node.path;
          prefixArgs.push(jsEntry);
        }
      } catch {}
    }
    const res = await execSubprocessRaw(launchCmd, [...prefixArgs, "-p", ""], projectRoot, {
      trackActive: true,
      timeoutMs: 240000,
      stdinText: prompt,
      extraPathDirs,
      onStdoutChunk: opts.onStreamDelta,
    });
    return { ...res, plots: [], variables: {} };
  }

  const cleanPrompt = prompt.replace(/\r?\n/g, " ").slice(0, 6000);
  const res = await execSubprocessRaw(exe, [cleanPrompt], projectRoot, {
    trackActive: true,
    timeoutMs: 240000,
    extraPathDirs,
    onStdoutChunk: opts.onStreamDelta,
  });
  return { ...res, plots: [], variables: {} };
}
