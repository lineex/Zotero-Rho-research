/**
 * Line-oriented 3-way merge for Rho document / manuscript disk tracking:
 * - Clean local draft follows external disk edits automatically
 * - Non-overlapping local & disk edits merge cleanly
 * - Overlapping edits keep local draft and flag conflicts explicitly
 */
export interface ThreeWayMergeResult {
  merged: string;
  conflict: boolean;
  conflictLines: number[];
}

export function mergeTextThreeWay(
  baseText: string,
  localText: string,
  diskText: string,
): ThreeWayMergeResult {
  const norm = (s: string) => String(s || "").replace(/\r\n/g, "\n");
  const base = norm(baseText);
  const local = norm(localText);
  const disk = norm(diskText);

  if (local === disk) return { merged: local, conflict: false, conflictLines: [] };
  if (local === base) return { merged: disk, conflict: false, conflictLines: [] };
  if (disk === base) return { merged: local, conflict: false, conflictLines: [] };

  const bLines = base.split("\n");
  const lLines = local.split("\n");
  const dLines = disk.split("\n");
  const maxLen = Math.max(bLines.length, lLines.length, dLines.length);

  const out: string[] = [];
  const conflictLines: number[] = [];

  for (let i = 0; i < maxLen; i++) {
    const bv = bLines[i];
    const lv = lLines[i];
    const dv = dLines[i];

    if (lv === dv) {
      if (lv !== undefined) out.push(lv);
    } else if (lv === bv) {
      if (dv !== undefined) out.push(dv);
    } else if (dv === bv) {
      if (lv !== undefined) out.push(lv);
    } else {
      conflictLines.push(i + 1);
      if (lv !== undefined) out.push(lv);
    }
  }

  return {
    merged: conflictLines.length ? local : out.join("\n"),
    conflict: conflictLines.length > 0,
    conflictLines,
  };
}
