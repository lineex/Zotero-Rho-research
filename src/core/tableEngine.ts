export interface ParsedTable {
  headers: string[];
  rows: string[][];
  delimiter: string;
}

export interface ColumnProfile {
  name: string;
  type: "number" | "string" | "empty";
  count: number;
  missing: number;
  unique: number;
  mean?: number;
  sd?: number;
  min?: number;
  q25?: number;
  median?: number;
  q75?: number;
  max?: number;
  iqr?: number;
}

export interface TableDiffResult {
  addedColumns: string[];
  removedColumns: string[];
  addedRows: Array<{ index: number; key: string; values: string[] }>;
  removedRows: Array<{ index: number; key: string; values: string[] }>;
  changedCells: Array<{ rowKey: string; column: string; before: string; after: string }>;
  unchangedRowCount: number;
}

export function detectDelimiter(text: string): string {
  const firstLine = String(text || "").split(/\r?\n/)[0] || "";
  const tabs = (firstLine.match(/\t/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  const semis = (firstLine.match(/;/g) || []).length;
  if (tabs >= commas && tabs > 0) return "\t";
  if (semis > commas && semis > 0) return ";";
  return ",";
}

export function parseDelimitedTable(rawText: string, explicitDelimiter?: string): ParsedTable {
  const text = String(rawText || "").replace(/^\uFEFF/, "");
  const delimiter = explicitDelimiter || detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim() !== ""));
  if (!nonEmpty.length) return { headers: [], rows: [], delimiter };
  const headers = nonEmpty[0].map((h, idx) => h.trim() || `col_${idx + 1}`);
  const body = nonEmpty.slice(1).map((r) => {
    const padded = r.slice(0, headers.length);
    while (padded.length < headers.length) padded.push("");
    return padded;
  });
  return { headers, rows: body, delimiter };
}

function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * p;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base];
}

export function profileTable(table: ParsedTable): ColumnProfile[] {
  return table.headers.map((name, colIdx) => {
    const rawVals = table.rows.map((r) => (r[colIdx] ?? "").trim());
    const nonEmpty = rawVals.filter((v) => v !== "" && v.toLowerCase() !== "na" && v.toLowerCase() !== "null");
    const missing = rawVals.length - nonEmpty.length;
    const unique = new Set(nonEmpty).size;
    if (!nonEmpty.length) {
      return { name, type: "empty", count: 0, missing, unique: 0 };
    }
    const nums = nonEmpty.map((v) => Number(v));
    const allNumeric = nums.every((n) => Number.isFinite(n));
    if (!allNumeric) {
      return { name, type: "string", count: nonEmpty.length, missing, unique };
    }
    const sorted = [...nums].sort((a, b) => a - b);
    const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
    const variance =
      nums.length > 1
        ? nums.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (nums.length - 1)
        : 0;
    const q25 = quantile(sorted, 0.25);
    const median = quantile(sorted, 0.5);
    const q75 = quantile(sorted, 0.75);
    return {
      name,
      type: "number",
      count: nums.length,
      missing,
      unique,
      mean: Number(mean.toFixed(4)),
      sd: Number(Math.sqrt(variance).toFixed(4)),
      min: sorted[0],
      q25: Number(q25.toFixed(4)),
      median: Number(median.toFixed(4)),
      q75: Number(q75.toFixed(4)),
      max: sorted[sorted.length - 1],
      iqr: Number((q75 - q25).toFixed(4)),
    };
  });
}

export function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return NaN;
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0, dx2 = 0, dy2 = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const denom = Math.sqrt(dx2 * dy2);
  return denom === 0 ? NaN : num / denom;
}

export function computeCorrelationMatrix(table: ParsedTable): { columns: string[]; matrix: number[][] } {
  const profiles = profileTable(table);
  const numCols = profiles
    .map((p, idx) => ({ p, idx }))
    .filter((x) => x.p.type === "number");
  const columns = numCols.map((x) => x.p.name);
  const matrix = numCols.map((a) =>
    numCols.map((b) => {
      const pairsA: number[] = [];
      const pairsB: number[] = [];
      for (const r of table.rows) {
        const va = Number(r[a.idx]);
        const vb = Number(r[b.idx]);
        if (Number.isFinite(va) && Number.isFinite(vb)) {
          pairsA.push(va);
          pairsB.push(vb);
        }
      }
      const rVal = pearsonCorrelation(pairsA, pairsB);
      return Number.isFinite(rVal) ? Number(rVal.toFixed(4)) : NaN;
    }),
  );
  return { columns, matrix };
}

function erfcApprox(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const ans =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? ans : 2 - ans;
}

export function welchTTest(a: number[], b: number[]): {
  nA: number;
  nB: number;
  meanA: number;
  meanB: number;
  meanDiff: number;
  t: number;
  df: number;
  pApprox: number;
} {
  if (a.length < 2 || b.length < 2) {
    throw new Error("Welch t-test requires at least 2 observations per group.");
  }
  const meanA = a.reduce((s, v) => s + v, 0) / a.length;
  const meanB = b.reduce((s, v) => s + v, 0) / b.length;
  const varA = a.reduce((s, v) => s + (v - meanA) ** 2, 0) / (a.length - 1);
  const varB = b.reduce((s, v) => s + (v - meanB) ** 2, 0) / (b.length - 1);
  const se2 = varA / a.length + varB / b.length;
  const t = se2 === 0 ? 0 : (meanA - meanB) / Math.sqrt(se2);
  const df =
    se2 === 0
      ? a.length + b.length - 2
      : (se2 * se2) /
        ((varA / a.length) ** 2 / (a.length - 1) + (varB / b.length) ** 2 / (b.length - 1));
  // Large-df normal approximation with Welch-adjusted effective z
  const z = Math.abs(t) * Math.sqrt(Math.max(1, df - 2) / Math.max(1, df));
  const pApprox = Math.min(1, Math.max(0, erfcApprox(z / Math.SQRT2)));
  return {
    nA: a.length,
    nB: b.length,
    meanA: Number(meanA.toFixed(4)),
    meanB: Number(meanB.toFixed(4)),
    meanDiff: Number((meanA - meanB).toFixed(4)),
    t: Number(t.toFixed(4)),
    df: Number(df.toFixed(2)),
    pApprox: Number(pApprox.toFixed(6)),
  };
}

export function mannWhitneyU(a: number[], b: number[]): {
  nA: number;
  nB: number;
  medianA: number;
  medianB: number;
  uStat: number;
  zScore: number;
  pApprox: number;
} {
  if (a.length < 1 || b.length < 1) {
    throw new Error("Mann-Whitney U 检验要求每组至少有 1 个数值。");
  }
  const combined = [
    ...a.map((v) => ({ v, grp: 0 })),
    ...b.map((v) => ({ v, grp: 1 })),
  ].sort((x, y) => x.v - y.v);
  const ranks = new Array<number>(combined.length);
  let tieCorrection = 0;
  let i = 0;
  while (i < combined.length) {
    let j = i;
    while (j + 1 < combined.length && combined[j + 1].v === combined[i].v) j++;
    const avgRank = (i + j + 2) / 2;
    const t = j - i + 1;
    if (t > 1) tieCorrection += t ** 3 - t;
    for (let k = i; k <= j; k++) ranks[k] = avgRank;
    i = j + 1;
  }
  let rA = 0;
  combined.forEach((item, idx) => {
    if (item.grp === 0) rA += ranks[idx];
  });
  const nA = a.length;
  const nB = b.length;
  const uA = rA - (nA * (nA + 1)) / 2;
  const uB = nA * nB - uA;
  const uStat = Math.min(uA, uB);
  const meanU = (nA * nB) / 2;
  const N = nA + nB;
  const varU =
    N > 1
      ? ((nA * nB) / 12) * (N + 1 - tieCorrection / (N * (N - 1)))
      : 0;
  const zScore = varU > 0 ? (Math.abs(uStat - meanU) - 0.5) / Math.sqrt(varU) : 0;
  const pApprox = Math.min(1, Math.max(0, erfcApprox(Math.max(0, zScore) / Math.SQRT2)));
  const med = (arr: number[]) => {
    const s = [...arr].sort((x, y) => x - y);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  return {
    nA,
    nB,
    medianA: Number(med(a).toFixed(4)),
    medianB: Number(med(b).toFixed(4)),
    uStat: Number(uStat.toFixed(2)),
    zScore: Number(zScore.toFixed(4)),
    pApprox: Number(pApprox.toFixed(6)),
  };
}

export function chiSquare2x2(a: number, b: number, c: number, d: number): {
  total: number;
  chi2: number;
  chi2Yates: number;
  pApprox: number;
  pYatesApprox: number;
  oddsRatio: number | null;
} {
  const total = a + b + c + d;
  if (total <= 0) throw new Error("2×2 列联表总样本量必须大于 0。");
  const r1 = a + b, r2 = c + d, c1 = a + c, c2 = b + d;
  const denom = r1 * r2 * c1 * c2;
  const det = a * d - b * c;
  const chi2 = denom > 0 ? (total * det * det) / denom : 0;
  const detY = Math.max(0, Math.abs(det) - total / 2);
  const chi2Yates = denom > 0 ? (total * detY * detY) / denom : 0;
  // For df=1, P(chi2 >= x) = erfc(sqrt(x / 2))
  const pApprox = Math.min(1, Math.max(0, erfcApprox(Math.sqrt(Math.max(0, chi2) / 2))));
  const pYatesApprox = Math.min(1, Math.max(0, erfcApprox(Math.sqrt(Math.max(0, chi2Yates) / 2))));
  const oddsRatio = b * c > 0 ? Number(((a * d) / (b * c)).toFixed(4)) : null;
  return {
    total,
    chi2: Number(chi2.toFixed(4)),
    chi2Yates: Number(chi2Yates.toFixed(4)),
    pApprox: Number(pApprox.toFixed(6)),
    pYatesApprox: Number(pYatesApprox.toFixed(6)),
    oddsRatio,
  };
}

export function linearRegression(x: number[], y: number[]): {
  n: number;
  slope: number;
  intercept: number;
  r: number;
  r2: number;
  tSlope: number;
  pApprox: number;
} {
  const n = Math.min(x.length, y.length);
  if (n < 3) throw new Error("一元线性回归至少需要 3 对数值观测。");
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) { sx += x[i]; sy += y[i]; }
  const mx = sx / n, my = sy / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx, dy = y[i] - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = my - slope * mx;
  const r = sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
  const r2 = r * r;
  const df = n - 2;
  const tSlope = Math.abs(r) >= 1 ? 999 : r * Math.sqrt(df / Math.max(1e-12, 1 - r2));
  const z = Math.abs(tSlope) * Math.sqrt(Math.max(1, df - 2) / Math.max(1, df));
  const pApprox = Math.min(1, Math.max(0, erfcApprox(z / Math.SQRT2)));
  return {
    n,
    slope: Number(slope.toFixed(5)),
    intercept: Number(intercept.toFixed(5)),
    r: Number(r.toFixed(4)),
    r2: Number(r2.toFixed(4)),
    tSlope: Number(tSlope.toFixed(4)),
    pApprox: Number(pApprox.toFixed(6)),
  };
}

export function diffTables(
  before: ParsedTable,
  after: ParsedTable,
  keyColumnIndex?: number,
): TableDiffResult {
  const beforeSet = new Set(before.headers);
  const afterSet = new Set(after.headers);
  const addedColumns = after.headers.filter((h) => !beforeSet.has(h));
  const removedColumns = before.headers.filter((h) => !afterSet.has(h));
  const commonColumns = before.headers.filter((h) => afterSet.has(h));

  const useKey =
    keyColumnIndex !== undefined &&
    keyColumnIndex >= 0 &&
    keyColumnIndex < before.headers.length &&
    after.headers.includes(before.headers[keyColumnIndex]);
  const keyName = useKey ? before.headers[keyColumnIndex!] : null;
  const afterKeyIdx = keyName ? after.headers.indexOf(keyName) : -1;

  const makeKey = (row: string[], idx: number, colIdx: number) =>
    colIdx >= 0 ? row[colIdx] || `#${idx + 1}` : `#${idx + 1}`;

  const beforeMap = new Map<string, { index: number; row: string[] }>();
  before.rows.forEach((row, idx) => {
    const k = makeKey(row, idx, useKey ? keyColumnIndex! : -1);
    beforeMap.set(k, { index: idx, row });
  });

  const afterMap = new Map<string, { index: number; row: string[] }>();
  after.rows.forEach((row, idx) => {
    const k = makeKey(row, idx, useKey ? afterKeyIdx : -1);
    afterMap.set(k, { index: idx, row });
  });

  const addedRows: TableDiffResult["addedRows"] = [];
  const removedRows: TableDiffResult["removedRows"] = [];
  const changedCells: TableDiffResult["changedCells"] = [];
  let unchangedRowCount = 0;

  for (const [k, a] of afterMap) {
    const b = beforeMap.get(k);
    if (!b) {
      addedRows.push({ index: a.index, key: k, values: a.row });
      continue;
    }
    let rowDiff = false;
    for (const col of commonColumns) {
      const bv = b.row[before.headers.indexOf(col)] ?? "";
      const av = a.row[after.headers.indexOf(col)] ?? "";
      if (bv !== av) {
        rowDiff = true;
        changedCells.push({ rowKey: k, column: col, before: bv, after: av });
      }
    }
    if (!rowDiff) unchangedRowCount++;
  }

  for (const [k, b] of beforeMap) {
    if (!afterMap.has(k)) {
      removedRows.push({ index: b.index, key: k, values: b.row });
    }
  }

  return {
    addedColumns,
    removedColumns,
    addedRows,
    removedRows,
    changedCells,
    unchangedRowCount,
  };
}
