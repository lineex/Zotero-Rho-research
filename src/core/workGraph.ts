export type GraphNodeKind =
  | "goal"
  | "paper"
  | "evidence"
  | "file"
  | "branch"
  | "handoff"
  | "manuscript";

export interface WorkGraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  subtitle?: string;
  status?: "ok" | "stale" | "active" | "accepted" | "parked";
  targetView: string;
  targetId?: string;
  x: number;
  y: number;
}

export interface WorkGraphEdge {
  from: string;
  to: string;
  label?: string;
}

export interface WorkGraphLayout {
  width: number;
  height: number;
  nodes: WorkGraphNode[];
  edges: WorkGraphEdge[];
}

export function buildWorkGraph(input: {
  projectName: string;
  researchQuestion?: string;
  papers: Array<{ key: string; citationKey: string; title: string }>;
  evidenceCount: number;
  files: Array<{ path: string; kind: string }>;
  branches: Array<{ id: string; parentId: string | null; title: string; status: string }>;
  manuscriptTitle: string;
  manuscriptStatus?: string;
}): WorkGraphLayout {
  const columns: WorkGraphNode[][] = [[], [], [], [], []];
  const edges: WorkGraphEdge[] = [];

  // Column 0: Project Goal
  const goalId = "node_goal";
  columns[0].push({
    id: goalId,
    kind: "goal",
    label: input.projectName,
    subtitle: (input.researchQuestion || "Research Goal").slice(0, 44),
    status: "active",
    targetView: "papers",
    x: 0,
    y: 0,
  });

  // Column 1: Papers + Evidence summary
  const paperNodes = input.papers.slice(0, 6);
  for (const p of paperNodes) {
    const id = `paper_${p.key}`;
    columns[1].push({
      id,
      kind: "paper",
      label: `@${p.citationKey}`,
      subtitle: p.title.slice(0, 32),
      status: "ok",
      targetView: "papers",
      targetId: p.key,
      x: 0,
      y: 0,
    });
    edges.push({ from: goalId, to: id });
  }
  if (input.evidenceCount > 0) {
    const evId = "node_evidence";
    columns[1].push({
      id: evId,
      kind: "evidence",
      label: `Evidence (${input.evidenceCount})`,
      subtitle: "PDF Highlights & Clips",
      status: "ok",
      targetView: "evidence",
      x: 0,
      y: 0,
    });
    edges.push({ from: goalId, to: evId });
  }

  // Column 2: Files / Data
  const fileNodes = input.files.slice(0, 5);
  for (const f of fileNodes) {
    const id = `file_${f.path}`;
    columns[2].push({
      id,
      kind: "file",
      label: f.path.split("/").pop() || f.path,
      subtitle: f.kind,
      status: "ok",
      targetView: f.kind === "table" ? "tables" : f.kind === "docx" ? "manuscript" : "files",
      targetId: f.path,
      x: 0,
      y: 0,
    });
    edges.push({ from: columns[1][0]?.id || goalId, to: id });
  }

  // Column 3: Branches
  const liveBranches = input.branches.filter((b) => b.status !== "trashed").slice(0, 7);
  const branchIds = new Set(liveBranches.map((b) => b.id));
  for (const b of liveBranches) {
    const id = `branch_${b.id}`;
    columns[3].push({
      id,
      kind: "branch",
      label: b.title.slice(0, 26),
      subtitle: b.status,
      status: b.status === "accepted" ? "accepted" : b.status === "parked" ? "parked" : "active",
      targetView: "branches",
      targetId: b.id,
      x: 0,
      y: 0,
    });
    if (b.parentId && branchIds.has(b.parentId)) {
      edges.push({ from: `branch_${b.parentId}`, to: id });
    } else {
      edges.push({ from: columns[2][0]?.id || columns[1][0]?.id || goalId, to: id });
    }
  }

  // Column 4: Manuscript
  const msId = "node_manuscript";
  columns[4].push({
    id: msId,
    kind: "manuscript",
    label: input.manuscriptTitle.slice(0, 28) || "Manuscript",
    subtitle: input.manuscriptStatus || "Active draft",
    status: input.manuscriptStatus === "missing" ? "stale" : "ok",
    targetView: "manuscript",
    x: 0,
    y: 0,
  });
  for (const b of liveBranches) {
    if (!b.parentId) {
      edges.push({ from: `branch_${b.id}`, to: msId });
    }
  }
  if (!liveBranches.length) {
    edges.push({ from: goalId, to: msId });
  }

  const colWidth = 210;
  const rowHeight = 76;
  const padX = 28;
  const padY = 28;
  const maxRows = Math.max(1, ...columns.map((c) => c.length));
  const height = Math.max(260, padY * 2 + maxRows * rowHeight);
  const width = padX * 2 + columns.length * colWidth;

  const nodes: WorkGraphNode[] = [];
  columns.forEach((col, cIdx) => {
    const colTotalH = col.length * rowHeight;
    const startY = Math.max(padY, (height - colTotalH) / 2);
    col.forEach((n, rIdx) => {
      n.x = padX + cIdx * colWidth;
      n.y = startY + rIdx * rowHeight;
      nodes.push(n);
    });
  });

  return { width, height, nodes, edges };
}
