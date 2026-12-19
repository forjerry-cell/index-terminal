// 指數輪動回測引擎（2026-12-19「指數客製」頁）
// 固定骨架（規格第 3 節，不開放修改）：
//   分數 =（63 日報酬＋126 日報酬）÷ 2 ÷ 63 日波動率（日報酬標準差年化）
//   依分數取前兩名，依分數差距線性映射權重（非全有全無）
//   總開關：加權指數跌破 120 日均線且所有候選 63 日報酬皆負 → 偏向防禦端（波動較低者）
//   檢核日收盤算分，次一交易日生效（避免前視）
// 可調參數（規格第 4 節）：檢核頻率、遲滯門檻、權重上限、最短持有、交易成本率。
// 投組日報酬以目標權重加權（每日再平衡至目標權重之近似，頁面揭露）；
// 週轉率以權重變化估算（單邊 = 0.5×Σ|Δw|），無成份資料時成本為上限估計。

export type IndexType = '混合' | '高息' | '領航';
export type Basis = 'PR' | 'TR';

export interface Candidate {
  id: string;
  name: string;
  type: IndexType;
  source: 'site' | 'csv';
  hasConstituents: boolean; // 站內指數有成份資料；CSV 匯入只有績效序列
  pr: { date: string; value: number }[];
  tr: { date: string; value: number }[] | null;
}

export interface RotationParams {
  freq: 'monthly' | 'quarterly';
  hysteresis: number; // 0–0.20，預設 0.10
  weightCap: number; // 0.60–1.00，預設 0.70（第一名權重上限）
  minHoldMonths: number; // 1–3，預設 1
  costRate: number; // 單邊 0–0.005，預設 0.0015
}

export const DEFAULT_PARAMS: RotationParams = {
  freq: 'monthly',
  hysteresis: 0.10,
  weightCap: 0.70,
  minHoldMonths: 1,
  costRate: 0.0015,
};

export interface ReviewLog {
  date: string; // 檢核日（收盤算分）
  effectiveDate: string; // 生效日（次一交易日）
  scores: Record<string, number>;
  ret63: Record<string, number>;
  ret126: Record<string, number>;
  vol63: Record<string, number>;
  weights: Record<string, number>; // 調整後目標權重（未調整時為原權重）
  adjusted: boolean;
  reason: string;
  totalSwitch: boolean;
  turnover: number; // 單邊週轉率（0–1）
}

export interface CurrentSignal {
  asOfDate: string; // 最新共同資料日（分數計算日）
  scores: Record<string, number>;
  ret63: Record<string, number>;
  ret126: Record<string, number>;
  vol63: Record<string, number>;
  ranking: string[]; // 依分數由高至低的候選 id
  currentWeights: Record<string, number>; // 目前持有權重（最近檢核決定）
  suggestedWeights: Record<string, number>; // 若今日檢核、含遲滯/最短持有/總開關的建議權重
  suggestion: string; // 建議說明
  lastReviewDate: string;
  lastEffectiveDate: string;
  nextReviewDate: string; // 下次檢核約定日（該月曆月末，實際為最後交易日）
  totalSwitch: boolean;
  totalSwitchNote: string;
}

export interface SeriesPoint { date: string; value: number }

export interface RotationResult {
  dates: string[];
  gross: SeriesPoint[];
  net: SeriesPoint[];
  equalWeight: SeriesPoint[];
  candidateSeries: Record<string, SeriesPoint[]>; // 正規化起點 100
  weightsByDate: { date: string; weights: Record<string, number> }[];
  log: ReviewLog[];
  startDate: string;
  endDate: string;
  adjustments: number;
  annualTurnover: number; // 年單邊週轉率
  annualCostDrag: number; // 年成本拖累（週轉×成本率）
  totalSwitchCount: number;
  gapWarnings: Record<string, number>; // 各候選在共同區間內缺日（以前值遞補）天數
  current: CurrentSignal;
}

const DAY = 864e5;

function align(candidates: Candidate[], basis: Basis) {
  // 共同交易日 = 各候選日期聯集（自最晚起始日後），缺日以前值遞補並計數
  const maps = candidates.map((c) => {
    const pts = (basis === 'TR' ? c.tr : c.pr) || [];
    return new Map(pts.map((p) => [p.date, p.value]));
  });
  const start = candidates.map((c) => ((basis === 'TR' ? c.tr : c.pr) || [])[0]?.date || '9999').sort().pop()!;
  const dateSet = new Set<string>();
  maps.forEach((m) => m.forEach((_, d) => { if (d >= start) dateSet.add(d); }));
  const dates = Array.from(dateSet).sort();
  const values: number[][] = candidates.map(() => []);
  const gaps: Record<string, number> = {};
  candidates.forEach((c, ci) => {
    let last: number | null = null;
    let gap = 0;
    // 起始日前最後一個值作為遞補種子
    const pts = ((basis === 'TR' ? c.tr : c.pr) || []).filter((p) => p.date <= start);
    if (pts.length) last = pts[pts.length - 1].value;
    for (const d of dates) {
      const v = maps[ci].get(d);
      if (v != null && v > 0) last = v;
      else gap++;
      values[ci].push(last ?? NaN);
    }
    gaps[c.id] = gap;
  });
  return { dates, values, gaps };
}

function scoreAt(values: number[][], ci: number, t: number) {
  const v = values[ci];
  const r63 = v[t] / v[t - 63] - 1;
  const r126 = v[t] / v[t - 126] - 1;
  const rets: number[] = [];
  for (let i = t - 62; i <= t; i++) rets.push(v[i] / v[i - 1] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  const vol = sd * Math.sqrt(252);
  const score = vol > 0 ? ((r63 + r126) / 2) / vol : 0;
  return { score, r63, r126, vol };
}

// 分數差距 → 第一名權重（線性映射）：分數相同 50%，第一名分數高出第二名 50%（或第二名 ≤0<第一名）達上限
export function mapWeight(s1: number, s2: number, cap: number): number {
  if (s1 <= 0 && s2 <= 0) return 0.5;
  if (s2 <= 0) return cap;
  const ratio = s1 / s2; // >=1（s1 為第一名）
  const frac = Math.min(1, Math.max(0, (ratio - 1) / 0.5));
  return 0.5 + (cap - 0.5) * frac;
}

export function runRotation(
  candidates: Candidate[],
  basis: Basis,
  params: RotationParams,
  taiex: { date: string; value: number }[] | null,
  allowCrossType = false,
): RotationResult | { error: string } {
  if (candidates.length < 2 || candidates.length > 4) return { error: '候選指數須為 2–4 條' };
  if (!allowCrossType && new Set(candidates.map((c) => c.type)).size > 1) return { error: '候選指數必須同類型' };
  for (const c of candidates) {
    const pts = basis === 'TR' ? c.tr : c.pr;
    if (!pts || pts.length < 200) return { error: `${c.name} 無 ${basis} 口徑資料或資料不足（至少約 200 個交易日）` };
  }
  const { dates, values, gaps } = align(candidates, basis);
  const n = dates.length;
  if (n < 200) return { error: '共同資料區間不足（至少約 200 個交易日）' };
  const k = candidates.length;

  // 加權指數 120 日均線（以候選共同日期對齊、缺日遞補）
  let taiexBelow: boolean[] | null = null;
  if (taiex && taiex.length > 150) {
    const tm = new Map(taiex.map((p) => [p.date, p.value]));
    const sorted = [...taiex].sort((a, b) => a.date.localeCompare(b.date));
    let last: number | null = null;
    let ptr = 0;
    const tv: number[] = [];
    for (const d of dates) {
      while (ptr < sorted.length && sorted[ptr].date <= d) { last = sorted[ptr].value; ptr++; }
      tv.push(last ?? NaN);
    }
    taiexBelow = tv.map((v, i) => {
      if (i < 119 || !isFinite(v)) return false;
      let s = 0, cnt = 0;
      for (let j = i - 119; j <= i; j++) if (isFinite(tv[j])) { s += tv[j]; cnt++; }
      return cnt >= 100 && v < s / cnt;
    });
    void tm;
  }

  // 檢核日：每月（或每季）最後一個共同交易日，且至少有 126 日歷史、且非最後一日
  const reviewIdx: number[] = [];
  for (let i = 126; i < n - 1; i++) {
    const cur = dates[i], next = dates[i + 1];
    const isMonthEnd = cur.slice(0, 7) !== next.slice(0, 7);
    if (!isMonthEnd) continue;
    if (params.freq === 'quarterly' && !['03', '06', '09', '12'].includes(cur.slice(5, 7))) continue;
    reviewIdx.push(i);
  }
  if (!reviewIdx.length) return { error: '資料區間內無可檢核日期（需至少 126 日歷史後有月末）' };

  const startIdx = reviewIdx[0];
  let weights = new Array(k).fill(0);
  let incumbent = -1; // 現任第一名（權重最高者）
  let lastAdjustDate: string | null = null;
  const log: ReviewLog[] = [];
  const weightsByDate: { date: string; weights: Record<string, number> }[] = [];
  // 每日生效權重與當日成本扣減率
  const dailyWeights: number[][] = dates.map(() => new Array(k).fill(0));
  const dailyCost = new Array(n).fill(0);
  let totalTurnover = 0;
  let adjustments = 0;
  let totalSwitchCount = 0;

  let pending: { from: number; w: number[] } | null = null;
  const reviewSet = new Set(reviewIdx);
  for (let i = startIdx; i < n; i++) {
    if (pending && i >= pending.from) {
      weights = pending.w;
      pending = null;
    }
    dailyWeights[i] = [...weights];
    if (!reviewSet.has(i)) continue;

    const stats = candidates.map((_, ci) => scoreAt(values, ci, i));
    const order = candidates.map((_, ci) => ci).sort((a, b) => stats[b].score - stats[a].score);
    const allNeg = stats.every((s) => s.r63 < 0);
    const totalSwitch = !!(taiexBelow && taiexBelow[i] && allNeg);

    let target = new Array(k).fill(0);
    let reason = '';
    let topTarget = order[0];
    if (totalSwitch) {
      // 防禦端：波動最低者拿上限權重，次低者拿其餘
      const byVol = candidates.map((_, ci) => ci).sort((a, b) => stats[a].vol - stats[b].vol);
      topTarget = byVol[0];
      target[byVol[0]] = params.weightCap;
      target[byVol[1]] = 1 - params.weightCap;
      reason = '總開關觸發：加權跌破 120 日均線且全候選 63 日報酬皆負，偏向低波動防禦端';
    } else {
      const [a, b] = order;
      const w1 = mapWeight(stats[a].score, stats[b].score, params.weightCap);
      target[a] = w1;
      target[b] = 1 - w1;
      reason = `分數前兩名 ${candidates[a].name}／${candidates[b].name} 權重映射`;
    }

    const isFirst = incumbent < 0;
    let adjusted = true;
    if (!isFirst && !totalSwitch) {
      const monthsHeld = lastAdjustDate
        ? (new Date(dates[i]).getTime() - new Date(lastAdjustDate).getTime()) / (30.44 * DAY)
        : Infinity;
      if (monthsHeld < params.minHoldMonths) {
        adjusted = false;
        reason = `最短持有 ${params.minHoldMonths} 月未滿，不調整`;
      } else if (topTarget !== incumbent) {
        const sNew = stats[topTarget].score;
        const sInc = stats[incumbent].score;
        const margin = sNew - sInc;
        const need = params.hysteresis * Math.max(Math.abs(sInc), 0.01);
        if (margin <= need) {
          adjusted = false;
          reason = `挑戰者 ${candidates[topTarget].name} 分數未贏現任 ${candidates[incumbent].name} 超過遲滯門檻 ${(params.hysteresis * 100).toFixed(0)}%，不調整`;
        }
      }
    }

    let turnover = 0;
    if (adjusted) {
      turnover = isFirst ? 1 : 0.5 * target.reduce((s, w, ci) => s + Math.abs(w - weights[ci]), 0);
      if (!isFirst && turnover < 1e-9) {
        adjusted = false;
        reason = '目標權重與現行相同，不調整';
        turnover = 0;
      } else {
        pending = { from: i + 1, w: target };
        incumbent = topTarget;
        lastAdjustDate = dates[i];
        adjustments++;
        totalTurnover += isFirst ? 0 : turnover; // 初始建倉不計入週轉
        if (totalSwitch) totalSwitchCount++;
        if (!isFirst) dailyCost[i + 1] = turnover * params.costRate;
      }
    }
    const effWeights = adjusted ? target : weights;
    log.push({
      date: dates[i],
      effectiveDate: dates[i + 1],
      scores: Object.fromEntries(candidates.map((c, ci) => [c.id, stats[ci].score])),
      ret63: Object.fromEntries(candidates.map((c, ci) => [c.id, stats[ci].r63])),
      ret126: Object.fromEntries(candidates.map((c, ci) => [c.id, stats[ci].r126])),
      vol63: Object.fromEntries(candidates.map((c, ci) => [c.id, stats[ci].vol])),
      weights: Object.fromEntries(candidates.map((c, ci) => [c.id, effWeights[ci]])),
      adjusted,
      reason,
      totalSwitch,
      turnover: adjusted && !isFirst ? turnover : 0,
    });
    weightsByDate.push({ date: dates[i + 1], weights: Object.fromEntries(candidates.map((c, ci) => [c.id, effWeights[ci]])) });
  }

  // 合成序列（起點 = 首個檢核日次日，=100）
  const s0 = startIdx + 1;
  const gross: SeriesPoint[] = [{ date: dates[s0], value: 100 }];
  const net: SeriesPoint[] = [{ date: dates[s0], value: 100 }];
  const equalWeight: SeriesPoint[] = [{ date: dates[s0], value: 100 }];
  let g = 100, nv = 100, eq = 100;
  for (let i = s0 + 1; i < n; i++) {
    const w = dailyWeights[i];
    let rp = 0, re = 0;
    for (let ci = 0; ci < k; ci++) {
      const r = values[ci][i] / values[ci][i - 1] - 1;
      rp += w[ci] * r;
      re += r / k;
    }
    g *= 1 + rp;
    nv *= (1 + rp) * (1 - dailyCost[i]);
    eq *= 1 + re;
    gross.push({ date: dates[i], value: g });
    net.push({ date: dates[i], value: nv });
    equalWeight.push({ date: dates[i], value: eq });
  }
  const candidateSeries: Record<string, SeriesPoint[]> = {};
  candidates.forEach((c, ci) => {
    const base = values[ci][s0];
    candidateSeries[c.id] = dates.slice(s0).map((d, j) => ({ date: d, value: (values[ci][s0 + j] / base) * 100 }));
  });

  const years = (new Date(dates[n - 1]).getTime() - new Date(dates[s0]).getTime()) / (365.25 * DAY);
  const annualTurnover = years > 0 ? totalTurnover / years : 0;

  // 目前訊號：以最新共同資料日算分（非檢核日亦顯示），建議權重套用與檢核日相同規則
  const curStats = candidates.map((_, ci) => scoreAt(values, ci, n - 1));
  const curOrder = candidates.map((_, ci) => ci).sort((a, b) => curStats[b].score - curStats[a].score);
  const curAllNeg = curStats.every((s) => s.r63 < 0);
  const curTaiexBelow = !!(taiexBelow && taiexBelow[n - 1]);
  const curTotalSwitch = curTaiexBelow && curAllNeg;
  let curTarget = new Array(k).fill(0);
  let curTop = curOrder[0];
  if (curTotalSwitch) {
    const byVol = candidates.map((_, ci) => ci).sort((a, b) => curStats[a].vol - curStats[b].vol);
    curTop = byVol[0];
    curTarget[byVol[0]] = params.weightCap;
    curTarget[byVol[1]] = 1 - params.weightCap;
  } else {
    const [a, b] = curOrder;
    const w1 = mapWeight(curStats[a].score, curStats[b].score, params.weightCap);
    curTarget[a] = w1;
    curTarget[b] = 1 - w1;
  }
  let suggested = curTarget;
  let suggestion = curTotalSwitch
    ? '總開關觸發，建議偏向低波動防禦端'
    : `分數第一名 ${candidates[curOrder[0]].name}，依分數差距映射權重`;
  if (!curTotalSwitch && incumbent >= 0 && curTop !== incumbent) {
    const monthsHeld = lastAdjustDate
      ? (new Date(dates[n - 1]).getTime() - new Date(lastAdjustDate).getTime()) / (30.44 * DAY)
      : Infinity;
    const need = params.hysteresis * Math.max(Math.abs(curStats[incumbent].score), 0.01);
    if (monthsHeld < params.minHoldMonths) {
      suggested = weights;
      suggestion = `最短持有 ${params.minHoldMonths} 月未滿，維持現行權重`;
    } else if (curStats[curTop].score - curStats[incumbent].score <= need) {
      suggested = weights;
      suggestion = `挑戰者 ${candidates[curTop].name} 分數未贏現任 ${candidates[incumbent].name} 超過遲滯門檻 ${(params.hysteresis * 100).toFixed(0)}%，維持現行權重`;
    }
  }
  // 下次檢核：下一個檢核月份的月曆月末（實際執行為該月最後交易日收盤）
  const endD = new Date(`${dates[n - 1]}T00:00:00Z`);
  let ny = endD.getUTCFullYear(), nm = endD.getUTCMonth(); // 0-based
  const isReviewMonth = (m: number) => params.freq === 'monthly' || [2, 5, 8, 11].includes(m);
  // 若最新資料日已是當月最後一天（或之後無交易日可知），檢核視為已過，往下一個檢核月
  const monthEnd = new Date(Date.UTC(ny, nm + 1, 0));
  if (!(isReviewMonth(nm) && endD.getTime() < monthEnd.getTime())) {
    do { nm++; if (nm > 11) { nm = 0; ny++; } } while (!isReviewMonth(nm));
  }
  const nextReview = new Date(Date.UTC(ny, nm + 1, 0));
  const nextReviewDate = nextReview.toISOString().slice(0, 10);
  const lastLog = log[log.length - 1];
  const current: CurrentSignal = {
    asOfDate: dates[n - 1],
    scores: Object.fromEntries(candidates.map((c, ci) => [c.id, curStats[ci].score])),
    ret63: Object.fromEntries(candidates.map((c, ci) => [c.id, curStats[ci].r63])),
    ret126: Object.fromEntries(candidates.map((c, ci) => [c.id, curStats[ci].r126])),
    vol63: Object.fromEntries(candidates.map((c, ci) => [c.id, curStats[ci].vol])),
    ranking: curOrder.map((ci) => candidates[ci].id),
    currentWeights: Object.fromEntries(candidates.map((c, ci) => [c.id, weights[ci]])),
    suggestedWeights: Object.fromEntries(candidates.map((c, ci) => [c.id, suggested[ci]])),
    suggestion,
    lastReviewDate: lastLog.date,
    lastEffectiveDate: lastLog.effectiveDate,
    nextReviewDate,
    totalSwitch: curTotalSwitch,
    totalSwitchNote: !taiexBelow
      ? '加權指數資料不足，總開關停用'
      : curTotalSwitch
        ? '觸發中：加權跌破 120 日均線且全候選 63 日報酬皆負'
        : `未觸發（加權${curTaiexBelow ? '在' : '未在'} 120 日均線下、全候選 63 日報酬${curAllNeg ? '皆負' : '未全負'}）`,
  };
  return {
    dates: dates.slice(s0),
    gross, net, equalWeight, candidateSeries, weightsByDate, log,
    startDate: dates[s0], endDate: dates[n - 1],
    adjustments, annualTurnover,
    annualCostDrag: annualTurnover * params.costRate,
    totalSwitchCount, gapWarnings: gaps, current,
  };
}

export interface PerfStats {
  total: number; cagr: number; vol: number; sharpe: number; maxdd: number;
  yearly: { year: string; ret: number }[];
}

export function perfStats(pts: SeriesPoint[]): PerfStats | null {
  if (pts.length < 2) return null;
  const vals = pts.map((p) => p.value);
  const total = vals[vals.length - 1] / vals[0] - 1;
  const years = (new Date(pts[pts.length - 1].date).getTime() - new Date(pts[0].date).getTime()) / (365.25 * DAY);
  const cagr = years > 0 ? Math.pow(1 + total, 1 / years) - 1 : 0;
  const rets = vals.slice(1).map((v, i) => v / vals[i] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  const vol = sd * Math.sqrt(252);
  const sharpe = vol > 0 ? (mean * 252) / vol : 0; // Rf=0
  let peak = vals[0], maxdd = 0;
  for (const v of vals) { peak = Math.max(peak, v); maxdd = Math.min(maxdd, v / peak - 1); }
  const byYear = new Map<string, { first: number; last: number; prevLast: number | null }>();
  let prevYearLast: number | null = null;
  for (const p of pts) {
    const y = p.date.slice(0, 4);
    if (!byYear.has(y)) byYear.set(y, { first: p.value, last: p.value, prevLast: prevYearLast });
    const e = byYear.get(y)!;
    e.last = p.value;
    prevYearLast = p.value;
  }
  const yearly = Array.from(byYear.entries()).map(([year, e]) => ({
    year, ret: e.last / (e.prevLast ?? e.first) - 1,
  }));
  return { total, cagr, vol, sharpe, maxdd, yearly };
}

export function segmentStats(pts: SeriesPoint[], from: string, to: string): PerfStats | null {
  const seg = pts.filter((p) => p.date >= from && p.date <= to);
  if (seg.length < 20) return null;
  return perfStats(seg);
}

// ---- CSV 匯入解析與檢查 ----
export interface CsvImportResult {
  ok: boolean;
  error?: string;
  warnings: string[];
  pr: { date: string; value: number }[];
  tr: { date: string; value: number }[] | null;
}

const DATE_HEADERS = ['日期', 'date'];
const PR_HEADERS = ['指數值', 'value', 'nav', 'pr'];
const TR_HEADERS = ['指數值tr', 'value_tr', 'tr'];
const CONSTITUENT_HINTS = ['成分股', '成份股', '權重', 'symbol', 'weight', 'stock', 'code', '代號'];

export function parseIndexCsv(text: string): CsvImportResult {
  const warnings: string[] = [];
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) return { ok: false, error: '檔案是空的', warnings, pr: [], tr: null };
  const lines = clean.split(/\r?\n/).filter((l) => l.trim());
  const splitRow = (l: string) => l.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
  const header = splitRow(lines[0]).map((h) => h.toLowerCase().replace(/\s/g, ''));
  const isConstituent = header.some((h) => CONSTITUENT_HINTS.includes(h));
  const dateCol = header.findIndex((h) => DATE_HEADERS.includes(h));
  const prCol = header.findIndex((h) => PR_HEADERS.includes(h));
  const trCol = header.findIndex((h) => TR_HEADERS.includes(h));
  if (isConstituent && prCol < 0) {
    return {
      ok: false, warnings, pr: [], tr: null,
      error: '這是成份股格式（日期／成份股／權重），本頁不收。本頁要的是已算好的指數值序列，格式：日期,指數值,指數值TR（TR 選填），例如 2020-01-02,100.00,100.00。請自平台匯出指數績效序列後再匯入。',
    };
  }
  if (dateCol < 0 || prCol < 0) {
    return {
      ok: false, warnings, pr: [], tr: null,
      error: '找不到必要欄位。正確格式：日期,指數值,指數值TR（TR 選填）；指數值欄名接受 指數值／value／NAV／PR。',
    };
  }
  const pr: { date: string; value: number }[] = [];
  const tr: { date: string; value: number }[] = [];
  const seen = new Set<string>();
  let bad = 0;
  for (let i = 1; i < lines.length; i++) {
    const cols = splitRow(lines[i]);
    const rawDate = (cols[dateCol] || '').replace(/\//g, '-');
    const m = rawDate.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    const v = Number((cols[prCol] || '').replace(/,/g, ''));
    if (!m || !isFinite(v)) { bad++; continue; }
    const date = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    if (seen.has(date)) return { ok: false, error: `日期重複：${date}`, warnings, pr: [], tr: null };
    seen.add(date);
    if (v <= 0) return { ok: false, error: `指數值須為正數：${date} = ${v}`, warnings, pr: [], tr: null };
    pr.push({ date, value: v });
    if (trCol >= 0) {
      const tv = Number((cols[trCol] || '').replace(/,/g, ''));
      if (isFinite(tv) && tv > 0) tr.push({ date, value: tv });
    }
  }
  if (bad) warnings.push(`略過 ${bad} 列無法解析的資料`);
  if (pr.length < 200) return { ok: false, error: `資料筆數不足（${pr.length} 筆，至少約 200 個交易日）`, warnings, pr: [], tr: null };
  const sorted = [...pr].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.some((p, i) => p.date !== pr[i].date)) warnings.push('日期未遞增，已自動排序');
  const spanDays = (new Date(sorted[sorted.length - 1].date).getTime() - new Date(sorted[0].date).getTime()) / DAY;
  if (spanDays < 365) return { ok: false, error: '資料期間不足 1 年', warnings, pr: [], tr: null };
  const trSorted = tr.length >= 200 ? [...tr].sort((a, b) => a.date.localeCompare(b.date)) : null;
  if (trCol >= 0 && !trSorted) warnings.push('TR 欄資料不足，已忽略 TR');
  return { ok: true, warnings, pr: sorted, tr: trSorted };
}
