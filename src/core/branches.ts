import { sha256Hex, truncateUtf8, utf8ByteLength } from "./identifiers";

/** Rho recursive conversation branch limits (exact parity with Rho 0.5.22 spec). */
export const BRANCH_LIMITS = {
  maxDepth: 32,
  maxSnapshotsPerBranch: 16,
  maxSnapshotBytes: 16_000,
  maxHandoffsPerParent: 64,
  maxHandoffFiles: 8,
  maxHandoffFileBytes: 8 * 1024 * 1024,
} as const;

export type BranchStatus = "active" | "accepted" | "parked" | "trashed";
export type HandoffDecision = "pending" | "accepted" | "revision_requested";

export interface BranchMessage {
  id: string;
  role: "user" | "assistant" | "note";
  content: string;
  itemKeys: string[];
  snapshotId?: string;
  createdAt: string;
}

export interface BranchSnapshot {
  id: string;
  parentBranchId: string;
  sourceMessageId: string | null;
  content: string;
  bytes: number;
  sha256: string;
  createdAt: string;
}

export interface HandoffFileRef {
  path: string;
  bytes: number;
  sha256: string;
}

export interface BranchHandoff {
  id: string;
  fromBranchId: string;
  fromBranchTitle: string;
  toBranchId: string;
  sourceMessageId: string | null;
  childMessageCountAtSubmit: number;
  summary: string;
  files: HandoffFileRef[];
  decision: HandoffDecision;
  reviewComment: string;
  submittedAt: string;
  reviewedAt?: string;
}

export interface StudyBranch {
  id: string;
  parentId: string | null;
  sourceMessageId?: string | null;
  zoteroCollectionKey?: string | null;
  itemKeys?: string[];
  title: string;
  goal: string;
  status: BranchStatus;
  summary: string;
  handoffNote: string;
  snapshots: BranchSnapshot[];
  activeSnapshotId?: string | null;
  handoffs: BranchHandoff[];
  messages: BranchMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface FlattenedBranch {
  branch: StudyBranch;
  depth: number;
}

export function flattenBranchTree(
  branches: StudyBranch[],
  options: { includeTrashed?: boolean; maxDepth?: number } = {},
): FlattenedBranch[] {
  const maxDepth = options.maxDepth ?? BRANCH_LIMITS.maxDepth;
  const live = options.includeTrashed
    ? branches
    : branches.filter((b) => b.status !== "trashed");
  const allIds = new Set(live.map((b) => b.id));
  const byParent = new Map<string | null, StudyBranch[]>();
  for (const b of live) {
    const key = b.parentId && allIds.has(b.parentId) ? b.parentId : null;
    const list = byParent.get(key) || [];
    list.push(b);
    byParent.set(key, list);
  }
  const out: FlattenedBranch[] = [];
  const visited = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    if (depth >= maxDepth) return;
    for (const child of byParent.get(parentId) || []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      out.push({ branch: child, depth });
      walk(child.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function getBranchDepth(branches: StudyBranch[], branchId: string): number {
  return getBranchAncestors(branches, branchId).length;
}

export function getBranchAncestors(branches: StudyBranch[], branchId: string): StudyBranch[] {
  const map = new Map(branches.map((b) => [b.id, b]));
  const ancestors: StudyBranch[] = [];
  let cur = map.get(branchId);
  const seen = new Set<string>();
  while (cur && cur.parentId && !seen.has(cur.id)) {
    seen.add(cur.id);
    const parent = map.get(cur.parentId);
    if (!parent) break;
    ancestors.unshift(parent);
    cur = parent;
  }
  return ancestors;
}

export async function createParentContextSnapshot(input: {
  id: string;
  projectName: string;
  researchQuestion?: string;
  falsifier?: string;
  ancestors: StudyBranch[];
  parentBranch: StudyBranch;
  sourceMessageId: string | null;
  createdAt?: string;
}): Promise<BranchSnapshot> {
  const lines: string[] = [
    `# Project: ${input.projectName}`,
    ...(input.researchQuestion ? [`Research Question: ${input.researchQuestion}`] : []),
    ...(input.falsifier ? [`Falsifier: ${input.falsifier}`] : []),
  ];

  if (input.ancestors.length) {
    lines.push("", "## Ancestor Context");
    for (const anc of input.ancestors) {
      lines.push(`- ${anc.title} (${anc.status}): ${anc.handoffNote || anc.summary || anc.goal || "-"}`);
    }
  }

  lines.push("", `## Parent Branch: ${input.parentBranch.title}`);
  if (input.parentBranch.goal) lines.push(`Goal: ${input.parentBranch.goal}`);

  const accepted = (input.parentBranch.handoffs || []).filter((h) => h.decision === "accepted");
  if (accepted.length) {
    lines.push("", "## Accepted Parent Handoffs");
    for (const h of accepted) {
      lines.push(`- From ${h.fromBranchTitle}: ${h.summary}`);
    }
  }

  const msgs = input.parentBranch.messages || [];
  let cutoff = msgs.length;
  if (input.sourceMessageId) {
    const idx = msgs.findIndex((m) => m.id === input.sourceMessageId);
    if (idx >= 0) cutoff = idx + 1;
  }
  const relevant = msgs.slice(0, cutoff);
  if (relevant.length) {
    lines.push("", "## Parent Messages up to Branch Point");
    for (const m of relevant) {
      lines.push(`[${m.role.toUpperCase()} ${m.id}] ${m.content}`);
    }
  }

  const bounded = truncateUtf8(lines.join("\n"), BRANCH_LIMITS.maxSnapshotBytes);
  const bytes = utf8ByteLength(bounded);
  const sha256 = await sha256Hex(bounded);
  return {
    id: input.id,
    parentBranchId: input.parentBranch.id,
    sourceMessageId: input.sourceMessageId,
    content: bounded,
    bytes,
    sha256,
    createdAt: input.createdAt || new Date().toISOString(),
  };
}

export interface HandoffFileCheck {
  path: string;
  exists: boolean;
  bytes?: number;
  sha256?: string;
}

export function evaluateHandoffStaleness(
  handoff: BranchHandoff,
  childBranch: StudyBranch | undefined,
  fileChecks: HandoffFileCheck[] = [],
): { stale: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!childBranch || childBranch.status === "trashed") {
    reasons.push("Child branch was removed or trashed.");
  } else {
    if (handoff.sourceMessageId && !childBranch.messages.some((m) => m.id === handoff.sourceMessageId)) {
      reasons.push("Source message no longer exists in child branch.");
    }
    if (childBranch.messages.length > handoff.childMessageCountAtSubmit) {
      reasons.push("Child branch has newer messages since submission.");
    }
  }
  const checkMap = new Map(fileChecks.map((f) => [f.path, f]));
  for (const ref of handoff.files || []) {
    const chk = checkMap.get(ref.path);
    if (!chk) continue;
    if (!chk.exists) {
      reasons.push(`File missing: ${ref.path}`);
    } else if (chk.bytes !== undefined && chk.bytes !== ref.bytes) {
      reasons.push(`File size changed: ${ref.path}`);
    } else if (chk.sha256 && chk.sha256 !== ref.sha256) {
      reasons.push(`File digest changed: ${ref.path}`);
    }
  }
  return { stale: reasons.length > 0, reasons };
}

export function buildResearchContextPrompt(input: {
  projectName: string;
  researchQuestion?: string;
  falsifier?: string;
  ancestors?: StudyBranch[];
  branch?: StudyBranch;
  activeSnapshot?: BranchSnapshot | null;
  skills?: Array<{ name: string; content: string }>;
  papers?: Array<{ citationKey: string; title: string; year?: string; abstract?: string; DOI?: string }>;
  clips?: Array<{ citationKey: string; pageLabel?: string; text: string; comment?: string }>;
  selectedDataRows?: Array<Record<string, string>>;
  analysisContext?: Array<{ kind: string; title: string; filePath?: string; detail: string }>;
}): string {
  const parts: string[] = [
    "You are a rigorous academic research assistant built natively into Zotero (Zotero-Rho-research).",
    `Project: ${input.projectName}`,
  ];
  if (input.researchQuestion?.trim()) parts.push(`Research Question: ${input.researchQuestion.trim()}`);
  if (input.falsifier?.trim()) parts.push(`Falsifier / Key Criterion: ${input.falsifier.trim()}`);

  if (input.activeSnapshot?.content) {
    parts.push(`\nInherited Parent Context Snapshot (${input.activeSnapshot.sha256.slice(0, 12)}):\n${input.activeSnapshot.content.slice(0, 4000)}`);
  } else if (input.ancestors?.length) {
    parts.push(
      "\nAncestor branch summaries:\n" +
        input.ancestors
          .map((a) => `- [${a.status}] ${a.title}: ${a.handoffNote || a.summary || a.goal || "(none)"}`)
          .join("\n"),
    );
  }

  if (input.branch) {
    parts.push(`\nCurrent branch: ${input.branch.title}`);
    if (input.branch.goal?.trim()) parts.push(`Branch goal: ${input.branch.goal.trim()}`);
    const accepted = (input.branch.handoffs || []).filter((h) => h.decision === "accepted");
    if (accepted.length) {
      parts.push(
        "\nAccepted child handoffs:\n" +
          accepted.map((h) => `- ${h.fromBranchTitle}: ${h.summary}`).join("\n"),
      );
    }
  }

  if (input.skills?.length) {
    parts.push(
      "\nActive Project Skills:\n" +
        input.skills.map((s) => `### Skill: ${s.name}\n${s.content.slice(0, 1800)}`).join("\n\n"),
    );
  }

  if (input.papers?.length) {
    parts.push(
      "\nLinked Zotero papers:\n" +
        input.papers
          .slice(0, 14)
          .map((p) => {
            const ab = p.abstract ? ` — Abstract: ${p.abstract.slice(0, 360)}` : "";
            return `- [@${p.citationKey}] ${p.title} (${p.year || "n.d."})${p.DOI ? ` DOI:${p.DOI}` : ""}${ab}`;
          })
          .join("\n"),
    );
  }

  if (input.clips?.length) {
    parts.push(
      "\nHighlighted evidence & PDF clips:\n" +
        input.clips
          .slice(0, 16)
          .map((c) => `- [@${c.citationKey}${c.pageLabel ? `, p.${c.pageLabel}` : ""}] "${c.text.slice(0, 240)}"${c.comment ? ` (Note: ${c.comment})` : ""}`)
          .join("\n"),
    );
  }

  if (input.selectedDataRows?.length) {
    parts.push(
      `\nSelected data rows from Chart/Table (${input.selectedDataRows.length}):\n` +
        JSON.stringify(input.selectedDataRows.slice(0, 25)),
    );
  }

  if (input.analysisContext?.length) {
    parts.push(
      "\nPinned Code / Table / Figure Inspection Focus (user explicitly selected these exact parts to analyze):\n" +
        input.analysisContext
          .slice(0, 12)
          .map(
            (item, idx) =>
              `### [${idx + 1}] (${item.kind.toUpperCase()}) ${item.title}${item.filePath ? ` — File: ${item.filePath}` : ""}\n${item.detail.slice(0, 2400)}`,
          )
          .join("\n\n"),
    );
  }

  parts.push(
    "\nGround every empirical claim in the provided papers, clips, handoffs, code outputs, figure regions, or data rows. Cite Zotero items as [@citationKey]. If evidence is missing, state it explicitly.",
  );
  return parts.join("\n");
}
