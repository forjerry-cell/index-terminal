'use client';
// 指數比較增強版（2026-12-19）：借鏡 FinQuant 平台優點（PR/TR 切換、區間正規化、
// 相對強弱、成本即時試算），避開其缺點（成本同口徑套用含基準、區間指標同步重算、
// 可勾選隱藏/換基準、狀態進 URL、可匯出 CSV、方法論揭露）。
import { useState, useEffect, useMemo, useCallback } from 'react';
import { supabasePublic as supabase } from '@/lib/supabase-public';
import Navbar from '@/components/Navbar';
import { INDEX_CATALOG } from '@/lib/index-catalog';
import { downloadCsv } from '@/lib/download-csv';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';

// 顏色依目錄順序固定，全站一致（不隨勾選順序改變）
const COLOR_BY_ID: Record<string, string> = Object.fromEntries(
  INDEX_CATALOG.map((i, k) => [i.indexId, ['#3b82f6', '#f2994a', '#10b981', '#a855f7', '#ef4444', '#eab308', '#06b6d4', '#ec4899', '#84cc16', '#f97316'][k]])
);
type Basis = 'PR' | 'TR';
type RangeKey = '1y' | 'ytd' | '3y' | 'all' | 'custom';
interface Row { date: string; value: number | null; value_tr: number | null }

const nameOf = (id: string) => INDEX_CATALOG.find((i) => i.indexId === id)?.name || id;
const hasTR = (id: string) => !!INDEX_CATALOG.find((i) => i.indexId === id)?.hasTR;

function metrics(vals: number[], dates: string[]) {
  if (vals.length < 2) return null;
  const total = vals[vals.length - 1] / vals[0] - 1;
  const years = (new Date(dates[dates.length - 1]).getTime() - new Date(dates[0]).getTime()) / (365.25 * 864e5);
  const cagr = years > 0 ? Math.pow(1 + total, 1 / years) - 1 : 0;
  const rets = vals.slice(1).map((v, i) => v / vals[i] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  const vol = sd * Math.sqrt(252);
  const sharpe = vol > 0 ? (mean * 252) / vol : 0; // Rf=0，頁面註明
  let peak = vals[0], maxdd = 0;
  for (const v of vals) { peak = Math.max(peak, v); maxdd = Math.min(maxdd, v / peak - 1); }
  return { total, cagr, vol, sharpe, maxdd };
}
const pct = (x: number | undefined) => (x == null || !isFinite(x) ? '—' : `${(x * 100).toFixed(2)}%`);

export default function ComparePage() {
  const [selected, setSelected] = useState<string[]>(['taiwan_high_beta', 'taiwan_momentum_30']);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [basis, setBasis] = useState<Basis>('PR');
  const [range, setRange] = useState<RangeKey>('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [benchmark, setBenchmark] = useState('taiwan_high_beta');
  const [feeDiscount, setFeeDiscount] = useState(10); // 折，10=不打折
  const [taxRate, setTaxRate] = useState(0.3); // 賣出證交稅 %
  const [mgmtRate, setMgmtRate] = useState(0); // 管理費年率 %
  const [turnover, setTurnover] = useState(100); // 年單邊換手假設 %
  const [series, setSeries] = useState<Record<string, Row[]>>({});
  const [copied, setCopied] = useState(false);

  // 初始狀態自 URL query 讀取（可分享連結）
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const idx = q.get('idx')?.split(',').filter((id) => INDEX_CATALOG.some((i) => i.indexId === id));
    if (idx?.length) setSelected(idx.slice(0, 6));
    if (q.get('basis') === 'TR') setBasis('TR');
    const r = q.get('range'); if (r && ['1y', 'ytd', '3y', 'all', 'custom'].includes(r)) setRange(r as RangeKey);
    if (q.get('start')) setCustomStart(q.get('start')!);
    if (q.get('end')) setCustomEnd(q.get('end')!);
    const bm = q.get('bm'); if (bm && INDEX_CATALOG.some((i) => i.indexId === bm)) setBenchmark(bm);
  }, []);

  // 狀態寫回 URL（不重載頁面）
  useEffect(() => {
    const q = new URLSearchParams({ idx: selected.join(','), basis, range, bm: benchmark });
    if (range === 'custom') { if (customStart) q.set('start', customStart); if (customEnd) q.set('end', customEnd); }
    window.history.replaceState(null, '', `?${q.toString()}`);
  }, [selected, basis, range, benchmark, customStart, customEnd]);

  const needed = useMemo(() => Array.from(new Set([...selected, benchmark])), [selected, benchmark]);
  useEffect(() => {
    (async () => {
      const out: Record<string, Row[]> = {};
      for (const id of needed) {
        const rows: Row[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase.from('index_performance').select('date,value,value_tr')
            .eq('index_id', id).neq('date', '1900-01-01').order('date', { ascending: true }).range(from, from + 999);
          if (error || !data?.length) break;
          rows.push(...(data as Row[]));
          if (data.length < 1000) break;
        }
        out[id] = rows;
      }
      setSeries(out);
    })();
  }, [needed]);

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= 6 ? s : [...s, id]));
  const toggleHidden = useCallback((id: string) =>
    setHidden((h) => { const n = new Set(h); n.has(id) ? n.delete(id) : n.add(id); return n; }), []);

  // 年化成本拖累（近似）：管理費 + 年換手×(買賣手續費0.1425%×折數/10×2 + 賣出證交稅)
  const annualDrag = mgmtRate / 100 + (turnover / 100) * (0.001425 * (feeDiscount / 10) * 2 + taxRate / 100);
  // 預設零成本，明確開關啟用才扣
  const [costEnabled, setCostEnabled] = useState(false);

  const { chartData, relData, table, rangeLabel } = useMemo(() => {
    const allDates = Array.from(new Set(needed.flatMap((id) => (series[id] || []).map((r) => r.date)))).sort();
    const last = allDates[allDates.length - 1] || '';
    let start = allDates[0] || '', end = last, label = '全部區間';
    if (range === '1y' && last) { const d = new Date(last); d.setFullYear(d.getFullYear() - 1); start = d.toISOString().slice(0, 10); label = '近1年'; }
    if (range === '3y' && last) { const d = new Date(last); d.setFullYear(d.getFullYear() - 3); start = d.toISOString().slice(0, 10); label = '近3年'; }
    if (range === 'ytd' && last) { start = `${last.slice(0, 4)}-01-01`; label = '今年以來 (YTD)'; }
    if (range === 'custom') { start = customStart || start; end = customEnd || end; label = '自訂區間'; }

    // 每條指數：區間內序列，正規化起點=100；TR 無資料者退回 PR 並標示
    const norm: Record<string, Map<string, number>> = {};
    const prOnly: Record<string, boolean> = {};
    for (const id of needed) {
      const rows = (series[id] || []).filter((r) => r.date >= start && r.date <= end);
      const useTR = basis === 'TR' && hasTR(id) && rows.some((r) => r.value_tr != null);
      prOnly[id] = basis === 'TR' && !useTR;
      const pts = rows.map((r) => ({ date: r.date, v: useTR ? r.value_tr : r.value })).filter((p) => p.v != null && p.v > 0) as { date: string; v: number }[];
      const m = new Map<string, number>();
      if (pts.length) {
        const base = pts[0].v;
        pts.forEach((p, i) => {
          let v = (p.v / base) * 100;
          if (costEnabled) v *= Math.pow(1 - annualDrag / 252, i); // 同口徑套用所有指數含基準
          m.set(p.date, v);
        });
      }
      norm[id] = m;
    }
    const dates = Array.from(new Set(needed.flatMap((id) => Array.from(norm[id].keys())))).sort();
    const chartData = dates.map((date) => {
      const row: any = { date };
      selected.forEach((id) => { const v = norm[id].get(date); if (v != null) row[id] = +v.toFixed(2); });
      return row;
    });
    // 相對強弱：各指數/基準，比值正規化起點=100（基準本身不畫）
    const relData = dates.map((date) => {
      const row: any = { date };
      const bm = norm[benchmark]?.get(date);
      selected.filter((id) => id !== benchmark).forEach((id) => {
        const v = norm[id].get(date);
        if (v != null && bm) row[id] = +((v / bm) * 100).toFixed(2);
      });
      return row;
    });
    const table = selected.map((id) => {
      const ds = Array.from(norm[id].keys()).sort();
      const vals = ds.map((d) => norm[id].get(d)!);
      return { id, name: nameOf(id) + (prOnly[id] ? '（僅PR）' : ''), start: ds[0] || '—', end: ds[ds.length - 1] || '—', m: metrics(vals, ds) };
    });
    return { chartData, relData, table, rangeLabel: `${label}（${start} ～ ${end}）` };
  }, [series, needed, selected, benchmark, basis, range, customStart, customEnd, costEnabled, annualDrag]);

  const visible = selected.filter((id) => !hidden.has(id));
  const btn = (active: boolean): React.CSSProperties => ({
    minHeight: 44, padding: '0.5rem 1rem', borderRadius: 8, cursor: 'pointer', fontSize: 16,
    border: '1px solid var(--panel-border)', background: active ? 'var(--accent)' : 'var(--panel-bg)',
    color: active ? '#fff' : 'var(--foreground)',
  });
  const input: React.CSSProperties = { minHeight: 44, fontSize: 16, padding: '0.4rem 0.6rem', borderRadius: 8, border: '1px solid var(--panel-border)', background: 'var(--panel-bg)', color: 'var(--foreground)', maxWidth: '100%', boxSizing: 'border-box' };

  return (
    <main>
      <Navbar />
      <div className="container" style={{ paddingTop: '1.5rem', paddingBottom: '3rem', fontSize: 16 }}>
        <h2>指數比較</h2>
        <p>勾選 2–6 條指數疊圖比較，區間起點正規化為 100，指標隨區間與口徑同步重算。點圖例可顯示/隱藏曲線。</p>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1rem', margin: '1rem 0' }}>
          {INDEX_CATALOG.map((i) => (
            <label key={i.slug} style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 44, cursor: 'pointer' }}>
              <input type="checkbox" checked={selected.includes(i.indexId)} onChange={() => toggle(i.indexId)} style={{ width: 20, height: 20 }} />
              <span style={{ color: COLOR_BY_ID[i.indexId], fontWeight: 700 }}>■</span>{i.name}
            </label>
          ))}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', margin: '0.5rem 0' }}>
          <button style={btn(basis === 'PR')} onClick={() => setBasis('PR')}>PR 價格指數</button>
          <button style={btn(basis === 'TR')} onClick={() => setBasis('TR')}>TR 含息指數</button>
          {(['1y', 'ytd', '3y', 'all', 'custom'] as RangeKey[]).map((r) => (
            <button key={r} style={btn(range === r)} onClick={() => setRange(r)}>
              {{ '1y': '近1年', ytd: 'YTD', '3y': '近3年', all: '全部', custom: '自訂' }[r]}
            </button>
          ))}
          {range === 'custom' && (<>
            <input type="date" aria-label="起始日期" style={input} value={customStart} onChange={(e) => setCustomStart(e.target.value)} />
            <input type="date" aria-label="結束日期" style={input} value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} />
          </>)}
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 44 }}>相對強弱基準
            <select aria-label="相對強弱基準" style={input} value={benchmark} onChange={(e) => setBenchmark(e.target.value)}>
              {INDEX_CATALOG.map((i) => <option key={i.slug} value={i.indexId}>{i.name}</option>)}
            </select>
          </label>
          <button style={btn(false)} onClick={() => { navigator.clipboard?.writeText(window.location.href); setCopied(true); }}>
            {copied ? '已複製連結' : '複製分享連結'}
          </button>
        </div>
        <p style={{ color: 'var(--text-muted)' }}>{rangeLabel} · 口徑 {basis}{basis === 'TR' ? '（無 TR 資料的指數以 PR 顯示並標示「僅PR」）' : ''}</p>

        <section className="card" style={{ minHeight: 400 }}>
          <ResponsiveContainer width="100%" height={360}>
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="date" tick={{ fontSize: 12 }} minTickGap={60} />
              <YAxis tick={{ fontSize: 12 }} domain={['auto', 'auto']} />
              <Tooltip />
              <Legend onClick={(e: any) => e?.dataKey && toggleHidden(String(e.dataKey))} />
              {visible.map((id) => (
                <Line key={id} type="monotone" dataKey={id} name={nameOf(id)} stroke={COLOR_BY_ID[id]} dot={false} strokeWidth={2} connectNulls />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </section>

        <h3 style={{ marginTop: '1.5rem' }}>相對強弱（相對 {nameOf(benchmark)}，起點=100）</h3>
        <section className="card" style={{ minHeight: 300 }}>
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={relData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="date" tick={{ fontSize: 12 }} minTickGap={60} />
              <YAxis tick={{ fontSize: 12 }} domain={['auto', 'auto']} />
              <Tooltip />
              <Legend onClick={(e: any) => e?.dataKey && toggleHidden(String(e.dataKey))} />
              {visible.filter((id) => id !== benchmark).map((id) => (
                <Line key={id} type="monotone" dataKey={id} name={nameOf(id)} stroke={COLOR_BY_ID[id]} dot={false} strokeWidth={2} connectNulls />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </section>

        <h3 style={{ marginTop: '1.5rem' }}>區間指標（{basis}，{rangeLabel}）</h3>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums' }}>
            <thead><tr>{['指數', '起訖', '總報酬', 'CAGR', '年化波動', 'Sharpe (Rf=0)', '最大回撤'].map((h) => (
              <th key={h} style={{ textAlign: 'left', padding: '0.6rem', borderBottom: '1px solid var(--panel-border)' }}>{h}</th>))}</tr></thead>
            <tbody>{table.map((r) => (
              <tr key={r.id}>
                <td style={{ padding: '0.6rem' }}><span style={{ color: COLOR_BY_ID[r.id], fontWeight: 700 }}>■</span> {r.name}</td>
                <td style={{ padding: '0.6rem' }}>{r.start} ～ {r.end}</td>
                <td style={{ padding: '0.6rem' }}>{pct(r.m?.total)}</td>
                <td style={{ padding: '0.6rem' }}>{pct(r.m?.cagr)}</td>
                <td style={{ padding: '0.6rem' }}>{pct(r.m?.vol)}</td>
                <td style={{ padding: '0.6rem' }}>{r.m ? r.m.sharpe.toFixed(2) : '—'}</td>
                <td style={{ padding: '0.6rem' }}>{pct(r.m?.maxdd)}</td>
              </tr>))}</tbody>
          </table>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
          <button style={btn(false)} onClick={() => downloadCsv(
            table.map((r) => ({ 指數: r.name, 起日: r.start, 訖日: r.end, 口徑: basis, 總報酬: pct(r.m?.total), CAGR: pct(r.m?.cagr), 年化波動: pct(r.m?.vol), Sharpe: r.m?.sharpe.toFixed(2) ?? '', 最大回撤: pct(r.m?.maxdd) })),
            ['指數', '起日', '訖日', '口徑', '總報酬', 'CAGR', '年化波動', 'Sharpe', '最大回撤'].map((h) => ({ key: h as any, header: h })),
            `指數比較指標_${basis}.csv`)}>下載指標表 CSV</button>
          <button style={btn(false)} onClick={() => downloadCsv(
            chartData.map((row: any) => Object.fromEntries([['日期', row.date], ...selected.map((id) => [nameOf(id), row[id] ?? ''])])),
            [{ key: '日期' as any, header: '日期' }, ...selected.map((id) => ({ key: nameOf(id) as any, header: nameOf(id) }))],
            `指數比較正規化序列_${basis}.csv`)}>下載正規化序列 CSV</button>
        </div>

        <h3 style={{ marginTop: '1.5rem' }}>成本試算（敏感度，非指數本身）</h3>
        <p style={{ color: 'var(--text-muted)' }}>
          指數為 gross（未扣任何成本，ETF 追蹤差距以此為基準）。以下試算預設關閉（零成本）；啟用後以「年化拖累近似」同口徑套用所有指數（含相對強弱基準）：
          年拖累 = 管理費年率 + 年單邊換手 ×（買賣手續費 0.1425%×折數/10×2 + 賣出證交稅），每日以拖累/252 扣除。此為近似估算，非逐筆精確成本。
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'center' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 44 }}>
            <input type="checkbox" checked={costEnabled} onChange={(e) => setCostEnabled(e.target.checked)} style={{ width: 20, height: 20 }} />啟用成本試算
          </label>
          {([['手續費折數（10=不打折）', feeDiscount, setFeeDiscount], ['賣出證交稅 %', taxRate, setTaxRate],
             ['管理費年率 %', mgmtRate, setMgmtRate], ['年單邊換手假設 %', turnover, setTurnover]] as const).map(([label, v, set]) => (
            <label key={label} style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 44 }}>{label}
              <input type="number" step="0.1" min="0" style={{ ...input, width: 90 }} value={v}
                onChange={(e) => set(Number(e.target.value) || 0)} disabled={!costEnabled} />
            </label>
          ))}
          {costEnabled && <span>年化拖累約 {pct(annualDrag)}</span>}
        </div>

        <h3 style={{ marginTop: '1.5rem' }}>方法論與資料揭露</h3>
        <ul style={{ lineHeight: 1.7, paddingLeft: '1.2rem' }}>
          <li>資料來源：Supabase index_performance 每日指數值；股價以 Yahoo Finance 為主，財報以公開資訊觀測站（MOPS）法定申報期限 point-in-time 取用。</li>
          <li>PR（價格指數）：分割調整收盤價，不含現金股利。TR（含息指數）：股利再投資還原（adj close 口徑），未扣股利稅。</li>
          <li>台灣強勢動能為含息口徑（Adj Close），無 PR／TR 分拆；那指領航強勢僅 PR（成份歷史僅 2026-03-31 起，不足以重算 TR）。切換 TR 時兩者以原口徑顯示並標示「僅PR」。</li>
          <li>存活者偏差：領航強勢母體為固定 115 檔名單重建，含存活者偏差，歷史績效偏樂觀；高息母體以市值/流動性門檻逐季篩選。</li>
          <li>現金利率假設 0%；主動版現金殘差（上限無法湊滿 100% 時）不計息。</li>
          <li>回測/實盤分段：上架日前為回測（模擬）績效，之後為每日盤後同步的實盤模擬，兩段方法一致但回測段非實際交易結果，不保證未來績效。</li>
          <li>指標口徑：年化以 252 交易日計，Sharpe 無風險利率 Rf=0；區間指標以區間起點正規化序列重算，各指數起訖日以其實際資料為準。</li>
        </ul>
      </div>
    </main>
  );
}
