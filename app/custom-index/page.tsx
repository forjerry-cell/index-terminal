'use client';
// 指數客製（2026-12-19）：指數輪動回測頁。規格：指數客製頁面規格_20261219.md
// 站內指數勾選 2–4 條同類型，或管理員匯入 CSV（日期/指數值/指數值TR）；
// 分數公式與權重映射為固定骨架，遲滯/頻率/權重上限/最短持有/成本率可調；
// 強制呈現雙基準（單一最佳＋等權）、樣本分段、週轉與扣成本績效。
// 匯入指數與情境存 Supabase（sql/add_custom_indices.sql），未建表前存瀏覽器備援。
import { useState, useEffect, useMemo, useCallback } from 'react';
import Navbar from '@/components/Navbar';
import { INDEX_CATALOG } from '@/lib/index-catalog';
import { fetchIndexRows } from '@/lib/index-data-client';
import { downloadCsv } from '@/lib/download-csv';
import { supabase } from '@/lib/supabase';
import { supabasePublic } from '@/lib/supabase-public';
import {
  Candidate, IndexType, Basis, RotationParams, DEFAULT_PARAMS,
  runRotation, perfStats, segmentStats, parseIndexCsv, SeriesPoint,
} from '@/lib/rotation-engine';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';

const TYPE_OF_GROUP: Record<string, IndexType> = { '領航系列': '領航', '高息系列': '高息', '混合系列': '混合' };
const PALETTE = ['#3b82f6', '#a855f7', '#10b981', '#ec4899'];
const pct = (x: number | undefined | null, d = 2) => (x == null || !isFinite(x) ? '—' : `${(x * 100).toFixed(d)}%`);
const signed = (x: number | undefined | null) => (
  <span style={{ color: x == null ? undefined : x >= 0 ? 'var(--up)' : 'var(--down)' }}>{pct(x)}</span>
);

interface ImportedIndex {
  id: string; name: string; type: IndexType; basis: 'PR' | 'TR' | 'both';
  pr: SeriesPoint[]; tr: SeriesPoint[] | null; storedIn: 'supabase' | 'browser';
}
interface Scenario {
  id: string; name: string; candidateIds: string[]; basis: Basis;
  params: RotationParams; storedIn: 'supabase' | 'browser';
}

const btn = (active: boolean): React.CSSProperties => ({
  minHeight: 44, padding: '0.5rem 1rem', borderRadius: 8, cursor: 'pointer', fontSize: 16,
  border: '1px solid var(--panel-border)', background: active ? 'var(--accent)' : 'var(--panel-bg)',
  color: active ? '#fff' : 'var(--foreground)',
});
const input: React.CSSProperties = {
  minHeight: 44, fontSize: 16, padding: '0.4rem 0.6rem', borderRadius: 8,
  border: '1px solid var(--panel-border)', background: 'var(--panel-bg)',
  color: 'var(--foreground)', maxWidth: '100%', boxSizing: 'border-box',
};
const th: React.CSSProperties = { textAlign: 'left', padding: '0.6rem', borderBottom: '1px solid var(--panel-border)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '0.6rem', whiteSpace: 'nowrap' };

export default function CustomIndexPage() {
  const [isAdmin, setIsAdmin] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>(['taiwan_hybrid_high_dividend_active', 'taiwan_hybrid_tw50_active']);
  const [basis, setBasis] = useState<Basis>('PR');
  const [params, setParams] = useState<RotationParams>({ ...DEFAULT_PARAMS });
  const [siteSeries, setSiteSeries] = useState<Record<string, { pr: SeriesPoint[]; tr: SeriesPoint[] | null }>>({});
  const [imported, setImported] = useState<ImportedIndex[]>([]);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [storageNote, setStorageNote] = useState('');
  const [taiex, setTaiex] = useState<SeriesPoint[] | null>(null);
  const [taiexFailed, setTaiexFailed] = useState(false);
  const [range, setRange] = useState<'1y' | '3y' | 'all' | 'custom'>('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState('');

  // CSV 匯入表單
  const [csvName, setCsvName] = useState('');
  const [csvType, setCsvType] = useState<IndexType>('混合');
  const [csvBasis, setCsvBasis] = useState<'PR' | 'TR' | 'both'>('both');
  const [csvText, setCsvText] = useState('');
  const [csvMsg, setCsvMsg] = useState('');
  const [scenarioName, setScenarioName] = useState('');

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      setUserEmail(user?.email ?? null);
      if (user) {
        // 站長信箱直接視為管理員（profiles.is_admin 欄位尚未建立前不擋站長）
        const ownerAdmin = user.email === 'forjerry@gmail.com';
        const { data } = await supabase.from('profiles').select('is_admin').eq('id', user.id).single();
        setIsAdmin(ownerAdmin || !!data?.is_admin);
      }
    })();
    fetch('/api/taiex').then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      setTaiex(j.rows);
    }).catch(() => setTaiexFailed(true));
    loadStored();
  }, []);

  const loadStored = useCallback(async () => {
    // 先試 Supabase，未建表則讀瀏覽器備援
    try {
      const { data: idx, error } = await supabasePublic
        .from('custom_indices').select('*').is('deleted_at', null).order('created_at');
      if (error) throw error;
      const list: ImportedIndex[] = [];
      for (const row of idx ?? []) {
        const perf: any[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error: e2 } = await supabasePublic
            .from('custom_index_performance').select('date,value,value_tr')
            .eq('custom_index_id', row.id).order('date').range(from, from + 999);
          if (e2) throw e2;
          perf.push(...(data ?? []));
          if (!data || data.length < 1000) break;
        }
        list.push({
          id: row.id, name: row.name, type: row.index_type, basis: row.basis, storedIn: 'supabase',
          pr: perf.filter((p) => p.value > 0).map((p) => ({ date: p.date, value: Number(p.value) })),
          tr: perf.some((p) => p.value_tr > 0)
            ? perf.filter((p) => p.value_tr > 0).map((p) => ({ date: p.date, value: Number(p.value_tr) })) : null,
        });
      }
      const { data: sc } = await supabasePublic
        .from('custom_scenarios').select('*').is('deleted_at', null).order('created_at');
      setImported(list);
      setScenarios((sc ?? []).map((s: any) => ({
        id: s.id, name: s.name, candidateIds: s.candidate_ids, basis: s.basis,
        params: s.params, storedIn: 'supabase' as const,
      })));
      setStorageNote('匯入指數與情境存於 Supabase（跨裝置）。');
    } catch {
      try {
        setImported(JSON.parse(localStorage.getItem('custom-indices-v1') || '[]'));
        setScenarios(JSON.parse(localStorage.getItem('custom-scenarios-v1') || '[]'));
      } catch { /* ignore */ }
      setStorageNote('Supabase 尚未建表（sql/add_custom_indices.sql），匯入指數與情境暫存瀏覽器；建表後改存資料庫。');
    }
  }, []);

  // 站內指數序列（勾選後載入）
  useEffect(() => {
    (async () => {
      const need = selected.filter((id) => INDEX_CATALOG.some((i) => i.indexId === id) && !siteSeries[id]);
      if (!need.length) return;
      const out = { ...siteSeries };
      for (const id of need) {
        const rows: any[] = await fetchIndexRows('perf', { index_id: id }).catch(() => []);
        out[id] = {
          pr: rows.filter((r) => r.value > 0).map((r) => ({ date: r.date, value: Number(r.value) })),
          tr: rows.some((r) => r.value_tr > 0)
            ? rows.filter((r) => r.value_tr > 0).map((r) => ({ date: r.date, value: Number(r.value_tr) })) : null,
        };
      }
      setSiteSeries(out);
    })();
  }, [selected, siteSeries]);

  const candidatesAll: (Candidate & { basisLabel: string })[] = useMemo(() => {
    const site = INDEX_CATALOG.map((i) => ({
      id: i.indexId, name: i.name, type: TYPE_OF_GROUP[i.group], source: 'site' as const,
      hasConstituents: true,
      pr: siteSeries[i.indexId]?.pr ?? [], tr: i.hasTR ? (siteSeries[i.indexId]?.tr ?? null) : null,
      basisLabel: i.hasTR ? 'PR／TR' : '僅PR',
    }));
    const csv = imported.map((x) => ({
      id: x.id, name: x.name, type: x.type, source: 'csv' as const, hasConstituents: false,
      pr: x.pr, tr: x.tr, basisLabel: x.basis === 'both' ? 'PR／TR' : `僅${x.basis}`,
    }));
    return [...site, ...csv];
  }, [siteSeries, imported]);

  const selectedCands = candidatesAll.filter((c) => selected.includes(c.id));
  const selectedType = selectedCands[0]?.type;
  const basisBlocked = selectedCands.filter((c) => basis === 'TR' && !c.tr);
  const deviated = JSON.stringify(params) !== JSON.stringify(DEFAULT_PARAMS);

  const toggle = (id: string) => {
    setNotice('');
    setSelected((s) => {
      if (s.includes(id)) return s.filter((x) => x !== id);
      if (s.length >= 4) { setNotice('候選上限 4 條'); return s; }
      const cand = candidatesAll.find((c) => c.id === id);
      const curType = candidatesAll.find((c) => c.id === s[0])?.type;
      if (curType && cand && cand.type !== curType) {
        setNotice(`同類型限制：已選${curType}類型，${cand.name} 是${cand.type}類型，不能一起輪動`);
        return s;
      }
      return [...s, id];
    });
  };

  const result = useMemo(() => {
    if (selectedCands.length < 2 || basisBlocked.length) return null;
    if (selectedCands.some((c) => c.source === 'site' && !c.pr.length)) return null; // 載入中
    return runRotation(selectedCands, basis, params, taiex);
  }, [selectedCands, basis, params, taiex, basisBlocked.length]);

  const ok = result && !('error' in result) ? result : null;
  const errMsg = result && 'error' in result ? result.error : '';

  const statsRows = useMemo(() => {
    if (!ok) return [];
    const candStats = selectedCands.map((c) => ({ id: c.id, name: c.name, s: perfStats(ok.candidateSeries[c.id]) }));
    const best = candStats.reduce((a, b) => ((b.s?.total ?? -Infinity) > (a.s?.total ?? -Infinity) ? b : a), candStats[0]);
    return [
      { id: 'net', name: '輪動合成（扣成本）', s: perfStats(ok.net), bold: true },
      { id: 'gross', name: '輪動合成（毛，未扣成本）', s: perfStats(ok.gross), bold: false },
      { id: 'equal', name: '等權持有全部候選（基準）', s: perfStats(ok.equalWeight), bold: false },
      { id: 'best', name: `單一最佳（事後）：${best.name}（基準）`, s: best.s, bold: false },
      ...candStats.map((c) => ({ id: c.id, name: c.name, s: c.s, bold: false })),
    ];
  }, [ok, selectedCands]);

  const verdict = useMemo(() => {
    if (!ok) return '';
    const net = perfStats(ok.net), eq = perfStats(ok.equalWeight);
    if (!net || !eq) return '';
    return net.cagr > eq.cagr
      ? `輪動扣成本 CAGR ${pct(net.cagr)}，贏過等權基準 ${pct(eq.cagr)}（訊號有資訊量，但仍須看分段與週轉）`
      : `輪動扣成本 CAGR ${pct(net.cagr)}，未贏過等權基準 ${pct(eq.cagr)}——依驗證協議，訊號無資訊量，不建議採用此參數組合`;
  }, [ok]);

  const segments = useMemo(() => {
    if (!ok) return [];
    const defs: [string, string, string][] = [
      ['2019–2022', '2019-01-01', '2022-12-31'],
      ['2023–2026', '2023-01-01', '2026-12-31'],
    ];
    const rows = defs.map(([label, f, t]) => ({
      label,
      net: segmentStats(ok.net, f, t),
      equal: segmentStats(ok.equalWeight, f, t),
      range: `${ok.net.find((p) => p.date >= f && p.date <= t)?.date ?? '—'} ～ ${[...ok.net].reverse().find((p) => p.date >= f && p.date <= t)?.date ?? '—'}`,
    }));
    if (rows.some((r) => !r.net)) {
      const mid = ok.net[Math.floor(ok.net.length / 2)]?.date ?? '';
      return [
        { label: '前半段', net: segmentStats(ok.net, ok.startDate, mid), equal: segmentStats(ok.equalWeight, ok.startDate, mid), range: `${ok.startDate} ～ ${mid}` },
        { label: '後半段', net: segmentStats(ok.net, mid, ok.endDate), equal: segmentStats(ok.equalWeight, mid, ok.endDate), range: `${mid} ～ ${ok.endDate}` },
      ];
    }
    return rows;
  }, [ok]);

  const chartData = useMemo(() => {
    if (!ok) return [];
    let start = ok.startDate, end = ok.endDate;
    if (range === '1y') { const d = new Date(end); d.setFullYear(d.getFullYear() - 1); start = d.toISOString().slice(0, 10); }
    if (range === '3y') { const d = new Date(end); d.setFullYear(d.getFullYear() - 3); start = d.toISOString().slice(0, 10); }
    if (range === 'custom') { start = customStart || start; end = customEnd || end; }
    const seriesMap: Record<string, SeriesPoint[]> = {
      net: ok.net, gross: ok.gross, equal: ok.equalWeight, ...ok.candidateSeries,
    };
    const norm: Record<string, Map<string, number>> = {};
    for (const [key, pts] of Object.entries(seriesMap)) {
      const seg = pts.filter((p) => p.date >= start && p.date <= end);
      const m = new Map<string, number>();
      if (seg.length) { const base = seg[0].value; seg.forEach((p) => m.set(p.date, (p.value / base) * 100)); }
      norm[key] = m;
    }
    return ok.dates.filter((d) => d >= start && d <= end).map((date) => {
      const row: any = { date };
      for (const key of Object.keys(seriesMap)) {
        const v = norm[key].get(date);
        if (v != null) row[key] = +v.toFixed(2);
      }
      return row;
    });
  }, [ok, range, customStart, customEnd]);

  const toggleHidden = useCallback((id: string) =>
    setHidden((h) => { const n = new Set(h); n.has(id) ? n.delete(id) : n.add(id); return n; }), []);

  async function handleImport() {
    setCsvMsg('');
    if (!isAdmin) { setCsvMsg('匯入需系統管理員登入'); return; }
    if (!csvName.trim()) { setCsvMsg('請填指數名稱'); return; }
    if (!csvText) { setCsvMsg('請先選擇 CSV 檔案'); return; }
    const parsed = parseIndexCsv(csvText);
    if (!parsed.ok) { setCsvMsg(parsed.error || '解析失敗'); return; }
    if (csvBasis !== 'PR' && !parsed.tr) { setCsvMsg('口徑勾選含 TR，但檔案沒有 TR 資料欄'); return; }
    if (csvBasis === 'PR' && parsed.tr) parsed.warnings.push('檔案含 TR 欄，依勾選僅匯入 PR');
    // 與已選站內指數重疊至少 1 年
    const siteSel = selectedCands.filter((c) => c.source === 'site' && c.pr.length);
    if (siteSel.length) {
      const sStart = Math.max(...siteSel.map((c) => new Date(c.pr[0].date).getTime()));
      const sEnd = Math.min(...siteSel.map((c) => new Date(c.pr[c.pr.length - 1].date).getTime()));
      const overlap = Math.min(sEnd, new Date(parsed.pr[parsed.pr.length - 1].date).getTime())
        - Math.max(sStart, new Date(parsed.pr[0].date).getTime());
      if (overlap < 365 * 864e5) { setCsvMsg('與已選站內指數重疊期間不足 1 年，擋下匯入'); return; }
    }
    const item: ImportedIndex = {
      id: `csv-${Date.now()}`, name: csvName.trim(), type: csvType, basis: csvBasis,
      pr: parsed.pr, tr: csvBasis === 'PR' ? null : parsed.tr, storedIn: 'browser',
    };
    // 先試 Supabase，失敗存瀏覽器
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const { data, error } = await supabase.from('custom_indices')
        .insert({ name: item.name, index_type: item.type, basis: item.basis, uploaded_by: user?.id })
        .select('id').single();
      if (error) throw error;
      const trMap = new Map((item.tr ?? []).map((p) => [p.date, p.value]));
      const rows = item.pr.map((p) => ({
        custom_index_id: data.id, date: p.date, value: p.value, value_tr: trMap.get(p.date) ?? null,
      }));
      for (let i = 0; i < rows.length; i += 500) {
        const { error: e2 } = await supabase.from('custom_index_performance').insert(rows.slice(i, i + 500));
        if (e2) throw e2;
      }
      item.id = data.id;
      item.storedIn = 'supabase';
    } catch {
      const all = [...imported, item];
      localStorage.setItem('custom-indices-v1', JSON.stringify(all.filter((x) => x.storedIn === 'browser')));
    }
    setImported((s) => [...s, item]);
    setCsvMsg(`匯入成功：${item.name}（${item.pr.length} 筆，${item.pr[0].date} ～ ${item.pr[item.pr.length - 1].date}，存於${item.storedIn === 'supabase' ? 'Supabase' : '瀏覽器'}）${parsed.warnings.length ? '；' + parsed.warnings.join('；') : ''}`);
    setCsvText(''); setCsvName('');
  }

  async function deleteImported(x: ImportedIndex) {
    if (!isAdmin) return;
    if (!window.confirm(`刪除匯入指數「${x.name}」？（軟刪除保留紀錄）`)) return;
    if (x.storedIn === 'supabase') {
      await supabase.from('custom_indices').update({ deleted_at: new Date().toISOString() }).eq('id', x.id);
    } else {
      const rest = imported.filter((i) => i.id !== x.id && i.storedIn === 'browser');
      localStorage.setItem('custom-indices-v1', JSON.stringify(rest));
    }
    setImported((s) => s.filter((i) => i.id !== x.id));
    setSelected((s) => s.filter((id) => id !== x.id));
  }

  async function saveScenario() {
    if (!isAdmin || !scenarioName.trim()) return;
    const sc: Scenario = {
      id: `sc-${Date.now()}`, name: scenarioName.trim(), candidateIds: selected,
      basis, params: { ...params }, storedIn: 'browser',
    };
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const { data, error } = await supabase.from('custom_scenarios')
        .insert({ name: sc.name, candidate_ids: sc.candidateIds, basis: sc.basis, params: sc.params, created_by: user?.id })
        .select('id').single();
      if (error) throw error;
      sc.id = data.id; sc.storedIn = 'supabase';
    } catch {
      const all = [...scenarios.filter((s) => s.storedIn === 'browser'), sc];
      localStorage.setItem('custom-scenarios-v1', JSON.stringify(all));
    }
    setScenarios((s) => [...s, sc]);
    setScenarioName('');
  }

  async function deleteScenario(sc: Scenario) {
    if (!isAdmin || !window.confirm(`刪除情境「${sc.name}」？`)) return;
    if (sc.storedIn === 'supabase') {
      await supabase.from('custom_scenarios').update({ deleted_at: new Date().toISOString() }).eq('id', sc.id);
    } else {
      localStorage.setItem('custom-scenarios-v1',
        JSON.stringify(scenarios.filter((s) => s.id !== sc.id && s.storedIn === 'browser')));
    }
    setScenarios((s) => s.filter((x) => x.id !== sc.id));
  }

  const nameOf = (id: string) => candidatesAll.find((c) => c.id === id)?.name || id;
  const costUpperBound = selectedCands.some((c) => !c.hasConstituents);

  return (
    <main>
      <Navbar />
      <div className="container" style={{ paddingTop: '1.5rem', paddingBottom: '3rem', fontSize: 16 }}>
        <h2>指數客製（指數輪動回測）</h2>
        <p>
          機械式決定投組何時採用哪條指數：分數 =（63 日報酬＋126 日報酬）÷ 2 ÷ 63 日波動率，
          依分數取前兩名線性映射權重（非全有全無），檢核日收盤算分、次日生效。
          候選須同類型（混合／高息／領航）、口徑一致（PR 對 PR、TR 對 TR）。
        </p>
        <p style={{ color: 'var(--text-muted)' }}>
          {userEmail ? `登入：${userEmail}${isAdmin ? '（系統管理員）' : '（非管理員，匯入與存情境停用）'}` : '未登入：可看回測、試改參數（不保存）；匯入與存情境需管理員登入。'}
          {' '}{storageNote}
          {taiexFailed && ' 加權指數資料取得失敗，總開關停用。'}
        </p>

        <h3 style={{ marginTop: '1.5rem' }}>1. 候選指數（勾選 2–4 條同類型）</h3>
        {(['混合', '高息', '領航'] as IndexType[]).map((t) => (
          <div key={t} style={{ margin: '0.5rem 0' }}>
            <strong>{t}類型</strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1rem' }}>
              {candidatesAll.filter((c) => c.type === t).map((c) => (
                <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 44, cursor: 'pointer' }}>
                  <input type="checkbox" checked={selected.includes(c.id)} onChange={() => toggle(c.id)}
                    style={{ width: 20, height: 20 }} />
                  {c.name}
                  <span style={{ color: 'var(--text-muted)', fontSize: 14 }}>
                    {c.source === 'csv' ? '匯入 · ' : ''}{c.basisLabel}
                  </span>
                </label>
              ))}
            </div>
          </div>
        ))}
        {notice && <p style={{ color: 'var(--up)' }}>{notice}</p>}
        {selectedType && <p style={{ color: 'var(--text-muted)' }}>已選 {selected.length} 條（{selectedType}類型）</p>}

        <details style={{ margin: '1rem 0' }}>
          <summary style={{ minHeight: 44, cursor: 'pointer', fontWeight: 700 }}>匯入指數 CSV（管理員）</summary>
          <div className="card" style={{ marginTop: '0.5rem' }}>
            <p style={{ color: 'var(--text-muted)' }}>
              格式：日期,指數值,指數值TR（TR 選填），UTF-8；日期接受 YYYY-MM-DD 或 YYYY/MM/DD。
              不收成份股格式（日期／成份股／權重）——請自平台匯出已算好的指數績效序列。
              檢查：日期無重複、數值為正、期間至少 1 年、與已選站內指數重疊至少 1 年；缺日以前值遞補並提示。
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
              <input style={input} placeholder="指數名稱" value={csvName} onChange={(e) => setCsvName(e.target.value)} />
              <label>類型
                <select style={input} value={csvType} onChange={(e) => setCsvType(e.target.value as IndexType)}>
                  {(['混合', '高息', '領航'] as IndexType[]).map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <label>口徑
                <select style={input} value={csvBasis} onChange={(e) => setCsvBasis(e.target.value as any)}>
                  <option value="both">PR／TR 雙口徑</option>
                  <option value="PR">僅 PR</option>
                  <option value="TR">僅 TR</option>
                </select>
              </label>
              <input type="file" accept=".csv,text/csv" style={{ minHeight: 44 }}
                onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsvText(await f.text()); }} />
              <button style={btn(true)} onClick={handleImport} disabled={!isAdmin}>匯入</button>
              <button style={btn(false)} onClick={() => downloadCsv(
                [{ 日期: '2020-01-02', 指數值: 100.0, 指數值TR: 100.0 }, { 日期: '2020-01-03', 指數值: 100.85, 指數值TR: 100.87 }],
                [{ key: '日期', header: '日期' }, { key: '指數值', header: '指數值' }, { key: '指數值TR', header: '指數值TR' }],
                '指數匯入範例.csv')}>下載範例 CSV</button>
            </div>
            {!isAdmin && <p style={{ color: 'var(--text-muted)' }}>匯入需系統管理員登入。</p>}
            {csvMsg && <p>{csvMsg}</p>}
            {imported.length > 0 && (
              <ul style={{ lineHeight: 1.8 }}>
                {imported.map((x) => (
                  <li key={x.id}>{x.name}（{x.type} · {x.basis === 'both' ? 'PR／TR' : `僅${x.basis}`} · {x.pr.length} 筆 · 存於{x.storedIn === 'supabase' ? 'Supabase' : '瀏覽器'}）
                    {isAdmin && <button style={{ ...btn(false), minHeight: 36, marginLeft: 8 }} onClick={() => deleteImported(x)}>刪除</button>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
        <h3 style={{ marginTop: '1.5rem' }}>2. 參數（固定骨架不開放；以下可調）</h3>
        <div className="card">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <button style={btn(basis === 'PR')} onClick={() => setBasis('PR')}>PR 價格指數</button>
            <button style={btn(basis === 'TR')} onClick={() => setBasis('TR')}>TR 含息指數</button>
            <span style={{ width: 16 }} />
            <button style={btn(params.freq === 'monthly')} onClick={() => setParams({ ...params, freq: 'monthly' })}>每月檢核（預設）</button>
            <button style={btn(params.freq === 'quarterly')} onClick={() => setParams({ ...params, freq: 'quarterly' })}>每季檢核</button>
          </div>
          {basisBlocked.length > 0 && (
            <p style={{ color: 'var(--up)' }}>
              口徑不一致擋下：{basisBlocked.map((c) => c.name).join('、')} 無 TR 資料，請改用 PR 或取消勾選。
            </p>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(260px,100%),1fr))', gap: '1rem', marginTop: '1rem' }}>
            {([
              ['遲滯門檻 %（預設 10）', params.hysteresis * 100, 0, 20, 1,
                (v: number) => setParams({ ...params, hysteresis: v / 100 })],
              ['權重上限 %（預設 70，第一名）', params.weightCap * 100, 60, 100, 5,
                (v: number) => setParams({ ...params, weightCap: v / 100 })],
              ['最短持有（月，預設 1）', params.minHoldMonths, 1, 3, 1,
                (v: number) => setParams({ ...params, minHoldMonths: v })],
              ['交易成本率 單邊 %（預設 0.15）', params.costRate * 100, 0, 0.5, 0.05,
                (v: number) => setParams({ ...params, costRate: v / 100 })],
            ] as const).map(([label, v, min, max, step, set]) => (
              <label key={label} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {label}：<strong>{Number(v.toFixed(2))}</strong>
                <input type="range" min={min} max={max} step={step} value={v} aria-label={label}
                  style={{ minHeight: 44, width: '100%' }}
                  onChange={(e) => set(Number(e.target.value))} />
              </label>
            ))}
          </div>
          {deviated && (
            <p style={{ color: 'var(--up)' }}>
              參數已偏離預設值——過度最佳化風險：請同時看下方樣本分段績效，勿只以全期結果挑參數。
              <button style={{ ...btn(false), minHeight: 36, marginLeft: 8 }}
                onClick={() => setParams({ ...DEFAULT_PARAMS })}>回復預設</button>
            </p>
          )}
          {ok && (
            <p>
              年單邊週轉率 <strong>{pct(ok.annualTurnover, 1)}</strong> ·
              年成本拖累 <strong>{pct(ok.annualCostDrag, 3)}</strong> ·
              權重調整 {ok.adjustments} 次 · 總開關觸發 {ok.totalSwitchCount} 次
              {costUpperBound && '（候選含匯入指數、無成份資料，週轉以權重變化估算，成本為上限估計）'}
            </p>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <input style={input} placeholder="情境名稱" value={scenarioName}
              onChange={(e) => setScenarioName(e.target.value)} />
            <button style={btn(false)} onClick={saveScenario} disabled={!isAdmin}>存為情境（管理員）</button>
            <div style={{ color: 'var(--text-muted)', fontSize: '0.9rem', lineHeight: 1.7 }}>
              <div><strong>權重上限</strong>：單條指數最多占投組比例（預設 70%，即最傾斜 70/30）。</div>
              <div><strong>月／季檢核</strong>：多久算一次分數決定是否調整；每月反應快、每季切換少成本低。</div>
              <div><strong>遲滯門檻</strong>：挑戰者分數須贏現任超過門檻（預設 10%）才調整，防來回切換。</div>
            </div>
            {scenarios.map((sc) => (
              <span key={sc.id} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                <button style={btn(false)} onClick={() => {
                  setSelected(sc.candidateIds); setBasis(sc.basis); setParams({ ...sc.params });
                }}>{sc.name}</button>
                {isAdmin && <button style={{ ...btn(false), minHeight: 36 }} aria-label={`刪除情境 ${sc.name}`}
                  onClick={() => deleteScenario(sc)}>✕</button>}
              </span>
            ))}
          </div>
        </div>

        <h3 style={{ marginTop: '1.5rem' }}>3. 回測結果{ok ? `（${basis}，${ok.startDate} ～ ${ok.endDate}，起點=100）` : ''}</h3>
        {errMsg && <p style={{ color: 'var(--up)' }}>{errMsg}</p>}
        {!ok && !errMsg && <p style={{ color: 'var(--text-muted)' }}>勾選 2–4 條同類型指數後自動回測（站內資料載入中亦同）。</p>}
        {ok && (<>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', margin: '0.5rem 0' }}>
            {(['1y', '3y', 'all', 'custom'] as const).map((r) => (
              <button key={r} style={btn(range === r)} onClick={() => setRange(r)}>
                {{ '1y': '近1年', '3y': '近3年', all: '全部', custom: '自訂' }[r]}
              </button>
            ))}
            {range === 'custom' && (<>
              <input type="date" aria-label="起始日期" style={input} value={customStart} onChange={(e) => setCustomStart(e.target.value)} />
              <input type="date" aria-label="結束日期" style={input} value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} />
            </>)}
            <span style={{ color: 'var(--text-muted)' }}>圖表區間起點正規化為 100；統計表為全期。點圖例顯示/隱藏。</span>
          </div>
          <section className="card" style={{ minHeight: 400 }}>
            <ResponsiveContainer width="100%" height={360}>
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} minTickGap={60} />
                <YAxis tick={{ fontSize: 12 }} domain={['auto', 'auto']} />
                <Tooltip />
                <Legend onClick={(e: any) => e?.dataKey && toggleHidden(String(e.dataKey))} />
                {!hidden.has('net') && <Line type="monotone" dataKey="net" name="輪動合成（扣成本）" stroke="#f59e0b" dot={false} strokeWidth={3} connectNulls />}
                {!hidden.has('gross') && <Line type="monotone" dataKey="gross" name="輪動合成（毛）" stroke="#f59e0b" strokeDasharray="4 4" dot={false} strokeWidth={1.5} connectNulls />}
                {!hidden.has('equal') && <Line type="monotone" dataKey="equal" name="等權基準" stroke="#9ca3af" strokeDasharray="6 3" dot={false} strokeWidth={2} connectNulls />}
                {selectedCands.map((c, i) => !hidden.has(c.id) && (
                  <Line key={c.id} type="monotone" dataKey={c.id} name={c.name}
                    stroke={PALETTE[i % PALETTE.length]} dot={false} strokeWidth={1.5} connectNulls />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </section>
          <p><strong>{verdict}</strong></p>
          {Object.entries(ok.gapWarnings).some(([, g]) => g > 0) && (
            <p style={{ color: 'var(--text-muted)' }}>
              缺日遞補提示：{Object.entries(ok.gapWarnings).filter(([, g]) => g > 0)
                .map(([id, g]) => `${nameOf(id)} 缺 ${g} 日（以前值遞補）`).join('；')}
            </p>
          )}

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums' }}>
              <thead><tr>{['序列', '總報酬', 'CAGR', '年化波動', 'Sharpe (Rf=0)', '最大回撤'].map((h) => (
                <th key={h} style={th}>{h}</th>))}</tr></thead>
              <tbody>{statsRows.map((r) => (
                <tr key={r.id} style={r.bold ? { fontWeight: 700 } : undefined}>
                  <td style={td}>{r.name}</td>
                  <td style={td}>{signed(r.s?.total)}</td>
                  <td style={td}>{signed(r.s?.cagr)}</td>
                  <td style={td}>{pct(r.s?.vol)}</td>
                  <td style={td}>{r.s ? r.s.sharpe.toFixed(2) : '—'}</td>
                  <td style={td}>{signed(r.s?.maxdd)}</td>
                </tr>))}</tbody>
            </table>
          </div>

          <h4 style={{ marginTop: '1.25rem' }}>逐年報酬（輪動扣成本／等權／各候選）</h4>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums' }}>
              <thead><tr>
                <th style={th}>年度</th><th style={th}>輪動（扣成本）</th><th style={th}>等權</th>
                {selectedCands.map((c) => <th key={c.id} style={th}>{c.name}</th>)}
              </tr></thead>
              <tbody>
                {(perfStats(ok.net)?.yearly ?? []).map((y) => (
                  <tr key={y.year}>
                    <td style={td}>{y.year}</td>
                    <td style={td}>{signed(y.ret)}</td>
                    <td style={td}>{signed(perfStats(ok.equalWeight)?.yearly.find((x) => x.year === y.year)?.ret)}</td>
                    {selectedCands.map((c) => (
                      <td key={c.id} style={td}>
                        {signed(perfStats(ok.candidateSeries[c.id])?.yearly.find((x) => x.year === y.year)?.ret)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h4 style={{ marginTop: '1.25rem' }}>樣本分段（強制呈現）</h4>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums' }}>
              <thead><tr>{['分段', '實際區間', '輪動 CAGR（扣成本）', '等權 CAGR', '輪動最大回撤', '等權最大回撤'].map((h) => (
                <th key={h} style={th}>{h}</th>))}</tr></thead>
              <tbody>{segments.map((s) => (
                <tr key={s.label}>
                  <td style={td}>{s.label}</td><td style={td}>{s.range}</td>
                  <td style={td}>{signed(s.net?.cagr)}</td><td style={td}>{signed(s.equal?.cagr)}</td>
                  <td style={td}>{signed(s.net?.maxdd)}</td><td style={td}>{signed(s.equal?.maxdd)}</td>
                </tr>))}</tbody>
            </table>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button style={btn(false)} onClick={() => downloadCsv(
              ok.dates.map((d, i) => ({
                日期: d, 輪動扣成本: ok.net[i].value.toFixed(2), 輪動毛: ok.gross[i].value.toFixed(2),
                等權基準: ok.equalWeight[i].value.toFixed(2),
                ...Object.fromEntries(selectedCands.map((c) => [c.name, ok.candidateSeries[c.id][i].value.toFixed(2)])),
                成本估計: costUpperBound ? '上限估計（無成份資料）' : '權重變化估算',
              })),
              [{ key: '日期', header: '日期' }, { key: '輪動扣成本', header: '輪動扣成本' },
               { key: '輪動毛', header: '輪動毛' }, { key: '等權基準', header: '等權基準' },
               ...selectedCands.map((c) => ({ key: c.name as any, header: c.name })),
               { key: '成本估計', header: '成本估計' }],
              `指數客製輪動序列_${basis}.csv`)}>下載合成序列 CSV</button>
            <button style={btn(false)} onClick={() => downloadCsv(
              ok.log.map((l) => ({
                檢核日: l.date, 生效日: l.effectiveDate,
                ...Object.fromEntries(selectedCands.map((c) => [`分數_${c.name}`, l.scores[c.id]?.toFixed(3) ?? ''])),
                ...Object.fromEntries(selectedCands.map((c) => [`權重_${c.name}`, pct(l.weights[c.id], 1)])),
                是否調整: l.adjusted ? '是' : '否', 總開關: l.totalSwitch ? '觸發' : '',
                單邊週轉率: pct(l.turnover, 2), 原因: l.reason,
              })),
              [{ key: '檢核日', header: '檢核日' }, { key: '生效日', header: '生效日' },
               ...selectedCands.map((c) => ({ key: `分數_${c.name}` as any, header: `分數_${c.name}` })),
               ...selectedCands.map((c) => ({ key: `權重_${c.name}` as any, header: `權重_${c.name}` })),
               { key: '是否調整', header: '是否調整' }, { key: '總開關', header: '總開關' },
               { key: '單邊週轉率', header: '單邊週轉率' }, { key: '原因', header: '原因' }],
              `指數客製切換紀錄_${basis}.csv`)}>下載切換紀錄 CSV</button>
          </div>

          <h3 style={{ marginTop: '1.5rem' }}>4. 切換紀錄</h3>
          <div style={{ overflowX: 'auto', maxHeight: 480, overflowY: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums' }}>
              <thead><tr>
                <th style={th}>檢核日</th>
                {selectedCands.map((c) => <th key={c.id} style={th}>分數<br />{c.name}</th>)}
                {selectedCands.map((c) => <th key={`w-${c.id}`} style={th}>權重<br />{c.name}</th>)}
                <th style={th}>週轉</th><th style={th}>說明</th>
              </tr></thead>
              <tbody>{[...ok.log].reverse().map((l) => (
                <tr key={l.date} style={l.adjusted ? undefined : { color: 'var(--text-muted)' }}>
                  <td style={td}>{l.date}</td>
                  {selectedCands.map((c) => <td key={c.id} style={td}>{l.scores[c.id]?.toFixed(3)}</td>)}
                  {selectedCands.map((c) => <td key={`w-${c.id}`} style={td}>{pct(l.weights[c.id], 1)}</td>)}
                  <td style={td}>{l.adjusted ? pct(l.turnover, 1) : '—'}</td>
                  <td style={{ ...td, whiteSpace: 'normal', minWidth: 220 }}>
                    {l.totalSwitch ? '總開關；' : ''}{l.reason}
                  </td>
                </tr>))}</tbody>
            </table>
          </div>
        </>)}

        <h3 style={{ marginTop: '1.5rem' }}>方法論與揭露</h3>
        <ul style={{ lineHeight: 1.7, paddingLeft: '1.2rem' }}>
          <li>固定骨架：分數 =（63 日報酬＋126 日報酬）÷ 2 ÷ 63 日波動率；前兩名依分數差距線性映射權重（分數相同 50/50，第一名高出 50% 達權重上限）；檢核日收盤算分、次一交易日生效。</li>
          <li>總開關：加權指數（Yahoo ^TWII）跌破 120 日均線且所有候選 63 日報酬皆負時，權重偏向波動較低的防禦端，覆蓋遲滯與最短持有。</li>
          <li>投組日報酬以目標權重加權（每日再平衡至目標權重之近似）；週轉率以權重變化估算（單邊 = 0.5×Σ|Δw|，初始建倉不計），成本於生效日扣除。候選無成份資料時無法計算成份重疊沖銷，成本為上限估計。</li>
          <li>雙基準：等權持有全部候選（每日再平衡、未扣成本）與事後單一最佳指數；贏不了等權代表訊號無資訊量。</li>
          <li>指數本身為 gross（未扣成本）；PR 不含現金股利，TR 為股利再投資還原（未扣股利稅）。回測績效非實際交易結果，不保證未來績效；輪動規則若寫入公開說明書，屬法規文件範疇。</li>
        </ul>
      </div>
    </main>
  );
}
