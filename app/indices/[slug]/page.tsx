'use client';

// 新指數頁骨架（2026-12-19 改版）：統計卡、PR/TR 走勢圖、三顆下載按鈕、成分股明細。
// 資料接 Supabase index_performance / index_constituents（index_id 見 lib/index-catalog）；
// 資料未上架時顯示「資料上架準備中」，不顯示假數字。
import { useState, useEffect, use } from 'react';
import { supabasePublic as supabase } from '@/lib/supabase-public';
import Navbar from '@/components/Navbar';
import MomentumPerformanceChart from '@/components/MomentumPerformanceChart';
import { INDEX_CATALOG } from '@/lib/index-catalog';
import { downloadCsv } from '@/lib/download-csv';
import { Download, Loader2 } from 'lucide-react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';

export default function IndexPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const entry = INDEX_CATALOG.find((i) => i.slug === slug);
  const [loading, setLoading] = useState(true);
  const [perf, setPerf] = useState<any[]>([]);
  const [consts, setConsts] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [quotes, setQuotes] = useState<Record<string, any>>({});
  const [loadError, setLoadError] = useState(false);
  const market = entry?.slug === 'nasdaq-high-beta' ? 'US' : 'TW';

  useEffect(() => {
    if (!entry) { setLoading(false); return; }
    let cancelled = false;
    (async () => {
      const fetchAll = async (table: string, order: [string, boolean][]) => {
        const rows: any[] = [];
        for (let from = 0; ; from += 1000) {
          let q = supabase.from(table).select('*').eq('index_id', entry.indexId);
          if (table === 'index_performance') q = q.neq('date', '1900-01-01');
          order.forEach(([col, asc]) => { q = q.order(col, { ascending: asc }); });
          const { data: page, error } = await q.range(from, from + 999);
          if (error) throw error;
          if (!page || page.length === 0) break;
          rows.push(...page);
          if (page.length < 1000) break;
        }
        return rows;
      };
      try {
        let p = await fetchAll('index_performance', [['date', true]]);
        if (entry.slug === 'taiwan-momentum') {
          try {
            const json = await (await fetch('/taiwan_momentum_30.json')).json();
            const map: Record<string, any> = {};
            (json?.performance || []).forEach((jp: any) => { map[jp.date] = jp; });
            p = p.map((r: any) => ({ ...r, tw50_value: map[r.date]?.tw50_value ?? null, original_value: map[r.date]?.original_value ?? null, value_post: map[r.date]?.value_post ?? null }));
          } catch (e) { console.error('momentum json load failed', e); }
        }
        if (cancelled) return;
        setPerf(p);
        // 最新成份先抓（limit 200），不等歷次成份上萬列——手機先看到資料（2026-12-19 iPhone 修正）
        const { data: latestRows, error: constErr } = await supabase.from('index_constituents')
          .select('*').eq('index_id', entry.indexId)
          .order('date', { ascending: false }).order('weight', { ascending: false }).limit(200);
        if (constErr) throw constErr;
        let latestConsts: any[] = [];
        if (latestRows && latestRows.length) {
          const latest = latestRows[0].date;
          latestConsts = latestRows.filter((x: any) => x.date === latest);
          if (!cancelled) setConsts(latestConsts);
        }
        if (!cancelled) setLoading(false);
        // 歷次成份背景載入（下載用），不擋畫面
        fetchAll('index_constituents', [['date', false], ['weight', false]])
          .then((all) => { if (!cancelled) setHistory(all); })
          .catch((e) => console.error('history load failed', e));
        if (latestConsts.length) {
          const symbols = latestConsts.map((c: any) => String(c.symbol).trim());
          try {
            const { data, error } = await supabase.from('constituent_quotes')
              .select('symbol,price,change_pct,ret20_pct,date')
              .eq('market', market).in('symbol', symbols);
            if (!error && data && data.length) {
              const map: Record<string, any> = {};
              data.forEach((q: any) => { map[q.symbol] = q; });
              if (!cancelled) setQuotes(map);
            } else {
              const res = await fetch(`/api/quotes?market=${market}&symbols=${encodeURIComponent(symbols.join(','))}`);
              const json = await res.json();
              if (!cancelled && json?.quotes) setQuotes(json.quotes);
            }
          } catch (e) { console.error('quotes load failed', e); }
        }
      } catch (e) {
        console.error('index page load failed', e);
        if (!cancelled) { setLoadError(true); setLoading(false); }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry?.slug]);

  if (!entry) return (<main><Navbar /><div className="container" style={{ paddingTop: '2rem' }}><h2>找不到此指數</h2></div></main>);
  if (loading) return <div className="auth-container"><Loader2 className="animate-spin" /><p>資料載入中…</p></div>;
  if (loadError) return (<main><Navbar /><div className="container" style={{ paddingTop: '2rem' }}>
    <h2>{entry.name}</h2><p>資料載入失敗（網路或伺服器問題），請重新整理或稍後再試。</p>
    <button className="btn btn-secondary" style={{ color: 'var(--foreground)', minHeight: 44 }} onClick={() => window.location.reload()}>重新載入</button>
  </div></main>);

  const hasData = perf.length > 0;
  const latest = hasData ? perf[perf.length - 1] : null;
  const first = hasData ? perf[0] : null;
  const years = hasData ? perf.length / 252 : 0;
  const cagr = hasData && first.value > 0 ? Math.pow(latest.value / first.value, 1 / years) - 1 : null;
  let peak = -Infinity, mdd = 0;
  perf.forEach((r) => { if (r.value > peak) peak = r.value; const dd = (peak - r.value) / peak; if (dd > mdd) mdd = dd; });
  const cashWeight = Math.max(0, 100 - consts.reduce((a, c) => a + (Number(c.weight) || 0), 0));
  const maxWeight = Math.max(...consts.map((c) => Number(c.weight) || 0), 0.01);
  const quoteDate = Object.values(quotes).map((q: any) => q.date).filter(Boolean).sort().pop();
  const fmtPrice = (v: any) => v == null ? '—' : Number(v).toLocaleString('en-US', { minimumFractionDigits: market === 'US' ? 2 : 0, maximumFractionDigits: 2 });
  const fmtPct = (v: any) => v == null ? <span>—</span>
    : <span className={Number(v) > 0 ? 'tw-up' : Number(v) < 0 ? 'tw-down' : undefined}>{Number(v) > 0 ? '+' : ''}{Number(v).toFixed(2)}%</span>;
  const constHalf = (rows: any[], cls: string) => (
    <div className={cls} style={{ overflowX: 'auto', minWidth: 0 }}>
      <table className="const-table">
        <thead><tr>
          <th>代號</th><th>名稱</th><th>權重</th>
          <th>最新價{market === 'US' ? '（USD）' : '（元）'}</th><th>日漲跌</th><th>近20日</th>
        </tr></thead>
        <tbody>
          {rows.map((c: any) => {
            const q = quotes[String(c.symbol).trim()];
            return (
              <tr key={c.symbol}>
                <td>{c.symbol}</td>
                <td className="const-name" title={c.name}>{c.name}</td>
                <td><span className="weight-cell">
                  <span>{Number(c.weight).toFixed(2)}%</span>
                  <span className="weight-bar" style={{ width: `${Math.max(4, (Number(c.weight) / maxWeight) * 56)}px` }} />
                </span></td>
                <td>{fmtPrice(q?.price)}</td>
                <td>{fmtPct(q?.change_pct)}</td>
                <td>{fmtPct(q?.ret20_pct)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
  const chartData = perf.map((r) => ({ date: r.date, PR: r.value, TR: r.value_tr ?? undefined }));

  const stat = (label: string, val: string) => (
    <div className="card" style={{ minWidth: 140, flex: '1 1 140px' }}>
      <div style={{ color: 'var(--text-muted)', fontSize: '0.875rem' }}>{label}</div>
      <div className="num" style={{ fontSize: '1.5rem', fontWeight: 700 }}>{val}</div>
    </div>
  );

  return (
    <main>
      <Navbar />
      <div className="container" style={{ paddingTop: '1.5rem', paddingBottom: '3rem' }}>
        <h2 style={{ marginBottom: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>{entry.name}<span className={`nav-kind ${entry.kind === '主動' ? 'kind-active' : 'kind-passive'}`}>{entry.kind}</span></h2>
        <p style={{ marginTop: 0 }}>{entry.desc}</p>
        <p style={{ fontSize: '0.875rem' }}>
          {hasData ? `資料區間 ${first.date} ～ ${latest.date} · 更新至 ${latest.date}` : '資料上架準備中'}
          {entry.hasTR ? ' · PR／TR 雙口徑' : entry.slug === 'taiwan-momentum' ? ' · 含息口徑（Adj Close），無 PR／TR 分拆' : ' · 僅 PR 口徑'}
          {entry.constituentNote ? ` · ${entry.constituentNote}` : ''}
        </p>

        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', margin: '1rem 0' }}>
          {stat('最新值 PR', hasData ? Number(latest.value).toFixed(2) : '—')}
          {entry.hasTR && stat('最新值 TR', hasData && latest.value_tr != null ? Number(latest.value_tr).toFixed(2) : '—')}
          {stat('年化報酬', cagr != null ? `${(cagr * 100).toFixed(2)}%` : '—')}
          {stat('最大回撤', hasData ? `-${(mdd * 100).toFixed(2)}%` : '—')}
          {stat('成分股檔數', consts.length ? String(consts.length) : '—')}
        </div>

        <section className="card" style={{ minHeight: 380 }}>
          <h3>走勢圖{entry.hasTR ? '（PR／TR 雙線）' : entry.slug === 'taiwan-momentum' ? '（多線對比，含息口徑）' : '（僅 PR）'}</h3>
          {hasData && entry.slug === 'taiwan-momentum' ? (
            <MomentumPerformanceChart data={perf} />
          ) : hasData ? (
            <ResponsiveContainer width="100%" height={320}>
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} minTickGap={60} />
                <YAxis tick={{ fontSize: 12 }} domain={['auto', 'auto']} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="PR" stroke="#3b82f6" dot={false} strokeWidth={2} />
                {entry.hasTR && <Line type="monotone" dataKey="TR" stroke="#f2994a" dot={false} strokeWidth={2} />}
              </LineChart>
            </ResponsiveContainer>
          ) : <p>資料上架準備中，上架後此處顯示 PR{entry.hasTR ? '／TR 雙口徑' : ''}走勢。</p>}
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginTop: '1rem' }}>
            <button className="btn btn-secondary" disabled={!hasData} style={{ color: 'var(--foreground)' }}
              onClick={() => downloadCsv(perf, [
                { key: 'date', header: '日期' }, { key: 'value', header: '指數值PR' },
                { key: 'value_tr', header: '指數值TR' }, { key: 'change_percent', header: '日漲跌幅(%)' },
              ], `${entry.indexId}_index.csv`)}>
              <Download size={16} /> 下載指數值 CSV
            </button>
            <button className="btn btn-secondary" disabled={!consts.length} style={{ color: 'var(--foreground)' }}
              onClick={() => downloadCsv(consts.map((c: any) => {
                const q = quotes[String(c.symbol).trim()] || {};
                return { ...c, price: q.price ?? '', change_pct: q.change_pct ?? '', ret20_pct: q.ret20_pct ?? '', quote_date: q.date ?? '' };
              }), [
                { key: 'date', header: '日期' }, { key: 'symbol', header: '代號' },
                { key: 'name', header: '名稱' }, { key: 'weight', header: '權重(%)' },
                { key: 'price', header: market === 'US' ? '最新價(USD)' : '最新價(元)' },
                { key: 'change_pct', header: '日漲跌(%)' }, { key: 'ret20_pct', header: '近20日報酬(%)' },
                { key: 'quote_date', header: '價格日期' },
              ], `${entry.indexId}_constituents.csv`)}>
              <Download size={16} /> 下載成分股 CSV
            </button>
            <button className="btn btn-secondary" disabled={!history.length} style={{ color: 'var(--foreground)' }}
              onClick={() => downloadCsv([...history].reverse(), [
                { key: 'date', header: '日期' }, { key: 'symbol', header: '代號' },
                { key: 'name', header: '名稱' }, { key: 'weight', header: '權重(%)' },
              ], `${entry.indexId}_constituents_history.csv`)}>
              <Download size={16} /> 下載歷次成分股 CSV
            </button>
          </div>
        </section>

        <section className="card" style={{ marginTop: '1rem' }}>
          <h3 style={{ margin: 0 }}>成分股明細與權重</h3>
          <p style={{ margin: '2px 0 1rem', fontSize: '0.875rem' }}>
            依最新審核權重排序 · 滿倉 {(100 - cashWeight).toFixed(1)}%{cashWeight > 0.05 ? ` · 現金 ${cashWeight.toFixed(1)}%` : ''}
            {consts.length ? ` · 成分股日期 ${consts[0].date}` : ''}
            {quoteDate ? ` · 價格日期 ${quoteDate}（紅漲綠跌）` : ''}
            {history.length ? ` · 歷次成分股 ${history[history.length - 1].date} ～ ${history[0].date}（共 ${history.length} 列）` : ''}
          </p>
          {consts.length ? (
            <div className="const-grid">
              {constHalf(consts.slice(0, Math.ceil(consts.length / 2)), 'const-half-1')}
              {constHalf(consts.slice(Math.ceil(consts.length / 2)), 'const-half-2')}
            </div>
          ) : <p>資料上架準備中。</p>}
        </section>
      </div>
    </main>
  );
}
