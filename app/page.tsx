'use client';

import { useState, useEffect, useMemo, Suspense } from 'react';
import { supabasePublic as supabase } from '@/lib/supabase-public';
import Navbar from '@/components/Navbar';
import PerformanceChart from '@/components/PerformanceChart';
import IndexOverview from '@/components/IndexOverview';
import { useSearchParams, useRouter } from 'next/navigation';
import { TrendingUp, ArrowUpRight, ArrowDownRight, Loader2, ShieldCheck, Flame, Layers, Download } from 'lucide-react';
import { downloadCsv } from '@/lib/download-csv';

function DashboardContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const indexParam = searchParams.get('index');

  // 舊書籤轉址（2026-12-19）：/?index=taiwan|nasdaq 改至統一版型指數頁
  useEffect(() => {
    if (indexParam === 'taiwan') router.replace('/indices/taiwan-high-beta');
    else if (indexParam === 'nasdaq') router.replace('/indices/nasdaq-high-beta');
  }, [indexParam, router]);

  // 映射短網址參數到資料庫 ID
  const currentIndex = indexParam === 'taiwan' ? 'taiwan_high_beta' 
                     : indexParam === 'nasdaq' ? 'nasdaq_high_beta'
                     : indexParam || 'taiwan_high_beta';
  
  const isNasdaq = currentIndex.includes('nasdaq');
  const indexName = isNasdaq ? '那指領航強勢指數' : '台灣領航強勢指數';
  const benchmarkName = isNasdaq ? '那斯達克 100 指數' : '台灣加權指數';
  const benchmarkShortName = isNasdaq ? '那指 100' : '加權指數';

  const indexDesc = isNasdaq 
    ? '以美國那斯達克 100 指數 (Nasdaq 100) 成分股為母體，每季回顧科技權值股過去一年相對於 QQQ 的波動彈性（Beta），精選爆發力最強的前 30 檔科技巨頭與高成長先鋒，並嚴格執行單一持股 10% 上限。在美股科技長牛格局中極大化超額成長回報。'
    : '以台灣上市櫃權值主流股為母體，每季回顧過去一年日報酬波動（Beta），精選全市場相對於大盤進攻動能最強的前 50 檔成分股，採 Beta 加權並配置個股 30% 與半導體產業 60% 權重上限。專為捕捉台股多頭主升段高彈性 Alpha 設計。';

  const [loading, setLoading] = useState(true);
  const [performanceData, setPerformanceData] = useState<any[]>([]);
  const [constituents, setConstituents] = useState<any[]>([]);
  // PR/TR 口徑切換（2026-12-19）：領航強勢已換重建 PR/TR 雙口徑；那指無 TR，僅 PR。
  const [basis, setBasis] = useState<'PR' | 'TR' | 'BOTH'>('BOTH');
  const hasTR = !isNasdaq;
  const basisKey = basis === 'TR' && hasTR ? 'value_tr' : 'value';
  const basisLabel = basis === 'TR' && hasTR ? 'TR' : 'PR';

  useEffect(() => {
    if (!indexParam) return; // 首頁總覽不載入單一指數資料
    async function loadDashboardData() {
      setLoading(true);
      // 1. 抓取圖表趨勢數據（分頁抓完整序列，PostgREST 單次上限 1000 列）
      const perfAll: any[] = [];
      for (let from = 0; ; from += 1000) {
        const { data: page } = await supabase
          .from('index_performance')
          .select('*')
          .eq('index_id', currentIndex)
          .neq('date', '1900-01-01')
          .order('date', { ascending: true })
          .range(from, from + 999);
        if (!page || page.length === 0) break;
        perfAll.push(...page);
        if (page.length < 1000) break;
      }
      setPerformanceData(perfAll);

      // 2. 抓取最新成分股
      const { data: consts } = await supabase
        .from('index_constituents')
        .select('*')
        .eq('index_id', currentIndex)
        .order('date', { ascending: false })
        .order('weight', { ascending: false })
        .limit(100);

      if (consts && consts.length > 0) {
        // 只取最新日期的資料
        const latestDate = consts[0].date;
        setConstituents(consts.filter((c: any) => c.date === latestDate));
      } else {
        setConstituents([]);
      }
      
      setLoading(false);
    }
    loadDashboardData();
  }, [currentIndex, isNasdaq]);


  const stats = useMemo(() => {
    const data = performanceData.filter((r: any) => r[basisKey] != null);
    if (!data.length) return null;
    const latest = data[data.length - 1];
    const oldest = data[0];
    const days = data.length;
    const totalReturn = latest[basisKey] / oldest[basisKey] - 1;
    const cagr = Math.pow(latest[basisKey] / oldest[basisKey], 252 / days) - 1;
    const bmLatest = latest.benchmark_value, bmOldest = oldest.benchmark_value;
    const hasBM = bmLatest != null && bmOldest != null && bmOldest > 0;
    let peak = -Infinity, mdd = 0;
    const returns: number[] = [];
    const annualMap: Record<string, { start: number; end: number }> = {};
    data.forEach((row: any, idx: number) => {
      const v = row[basisKey];
      if (v > peak) peak = v;
      const dd = (peak - v) / peak;
      if (dd > mdd) mdd = dd;
      if (idx > 0) returns.push((v - data[idx - 1][basisKey]) / data[idx - 1][basisKey]);
      const year = row.date.substring(0, 4);
      if (!annualMap[year]) annualMap[year] = { start: v, end: v }; else annualMap[year].end = v;
    });
    const avg = returns.reduce((a, b) => a + b, 0) / (returns.length || 1);
    const sd = Math.sqrt(returns.reduce((a, b) => a + Math.pow(b - avg, 2), 0) / (returns.length || 1));
    return {
      latestValue: latest[basisKey], latestChange: latest.change_percent, latestDate: latest.date,
      startDate: oldest.date, startValue: oldest[basisKey], totalReturn, cagr,
      totalReturnBM: hasBM ? bmLatest / bmOldest - 1 : null,
      cagrBM: hasBM ? Math.pow(bmLatest / bmOldest, 252 / days) - 1 : null,
      mdd: -mdd, sharpe: sd > 0 ? (avg / sd) * Math.sqrt(252) : 0,
      annualStats: Object.keys(annualMap).map((year) => ({ year, return: annualMap[year].end / annualMap[year].start - 1 })).sort((a, b) => Number(b.year) - Number(a.year)),
    };
  }, [performanceData, basisKey]);

  const chartData = useMemo(() => performanceData.map((r: any) => ({
    ...r,
    value: basis === 'TR' && hasTR ? r.value_tr : r.value,
  })), [performanceData, basis, hasTR]);

  if (!indexParam) return (<main><Navbar /><IndexOverview /></main>);
  if (loading) return <div className="auth-container"><Loader2 className="animate-spin" /></div>;

  return (
    <main>
      <Navbar forceActive={isNasdaq ? 'nasdaq' : 'taiwan'} />
      
      <div className="container" style={{ paddingTop: '2.5rem', paddingBottom: '5rem' }}>
        {/* 標頭介紹 (比照台灣強勢動能指數) */}
        <header className="flex justify-between items-center" style={{ marginBottom: '2.5rem', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.5rem' }}>
              <span className="tag" style={{
                background: isNasdaq ? 'rgba(6, 182, 212, 0.15)' : 'rgba(99, 102, 241, 0.15)',
                color: isNasdaq ? '#22d3ee' : '#818cf8',
                border: isNasdaq ? '1px solid rgba(6, 182, 212, 0.3)' : '1px solid rgba(99, 102, 241, 0.3)'
              }}>
                <Flame size={14} /> {isNasdaq ? '那指科技先鋒板塊 · 30 檔旗艦' : '核心權值高彈性板塊 · 50 檔旗艦'}
              </span>
              <span className="tag" style={{ background: 'rgba(16, 185, 129, 0.15)', color: 'var(--accent-secondary)' }}>
                <ShieldCheck size={14} /> {isNasdaq ? '科技長牛成長 · 每季定期調整' : '經典 Buy & Hold · 每季定期調整'}
              </span>
            </div>
            <h1 className="animate-fade">{indexName}</h1>
            <p className="animate-fade" style={{ animationDelay: '0.1s', color: 'var(--text-muted)', maxWidth: '750px', fontSize: '0.9375rem', marginTop: '0.35rem' }}>
              {indexDesc}
            </p>
          </div>
        </header>

        {/* 頂部四張關鍵指標卡片 */}
        {stats && (
          <section className="grid-4 gap-6" style={{ marginBottom: '2.5rem' }}>
            <div className="card animate-fade">
              <div className="flex justify-between items-center">
                <span style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', fontWeight: 600 }}>最新指數值（{basisLabel}）</span>
                <div className={`tag ${stats.latestChange >= 0 ? 'up' : 'down'}`}>
                  {stats.latestChange >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                  {Math.abs(stats.latestChange)}%
                </div>
              </div>
              <div style={{ fontSize: '2.25rem', fontWeight: 800, color: isNasdaq ? '#22d3ee' : '#818cf8', marginTop: '0.5rem' }}>
                {stats.latestValue.toFixed(2)}
              </div>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                基期 {stats.startDate} = {stats.startValue.toFixed(2)}
              </p>
            </div>

            <div className="card animate-fade" style={{ animationDelay: '0.05s' }}>
              <span style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', fontWeight: 600 }}>累積總報酬率（{basisLabel}）</span>
              <div style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--accent)', marginTop: '0.5rem' }}>
                +{(stats.totalReturn * 100).toFixed(1)}%
              </div>
              <p style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                {stats.totalReturnBM != null ? `基準 (${benchmarkShortName})：${stats.totalReturnBM >= 0 ? '+' : ''}${(stats.totalReturnBM * 100).toFixed(1)}%` : '基準：—'}
              </p>
            </div>

            <div className="card animate-fade" style={{ animationDelay: '0.1s' }}>
              <span style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', fontWeight: 600 }}>年化複合成長率 CAGR（{basisLabel}）</span>
              <div style={{ fontSize: '1.75rem', fontWeight: 800, color: stats.cagr >= 0 ? 'var(--up)' : 'var(--down)', marginTop: '0.5rem' }}>
                {(stats.cagr * 100).toFixed(2)}%
              </div>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                {stats.cagrBM != null ? `基準 (${benchmarkShortName})：${(stats.cagrBM * 100).toFixed(2)}%` : '基準：—'}
              </p>
            </div>

            <div className="card animate-fade" style={{ animationDelay: '0.15s' }}>
              <span style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', fontWeight: 600 }}>風險風報比 (MDD / Sharpe)</span>
              <div style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--foreground)', marginTop: '0.5rem' }}>
                {(stats.mdd * 100).toFixed(1)}%
              </div>
              <p style={{ fontSize: '0.8125rem', color: 'var(--accent-secondary)', marginTop: '0.25rem' }}>
                夏普比率 Sharpe: {stats.sharpe.toFixed(2)}
              </p>
            </div>
          </section>
        )}

        {/* 策略核心邏輯說明條 */}
        <section style={{ marginBottom: '2.5rem' }}>
          <div style={{
            background: isNasdaq
              ? 'linear-gradient(135deg, rgba(6, 182, 212, 0.08) 0%, rgba(99, 102, 241, 0.04) 100%)'
              : 'linear-gradient(135deg, rgba(99, 102, 241, 0.08) 0%, rgba(59, 130, 246, 0.04) 100%)',
            border: isNasdaq
              ? '1px solid rgba(6, 182, 212, 0.25)'
              : '1px solid rgba(99, 102, 241, 0.25)',
            borderRadius: '14px',
            padding: '1.5rem 2rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '1.25rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
              <div style={{
                padding: '12px',
                background: isNasdaq ? 'rgba(6, 182, 212, 0.2)' : 'rgba(99, 102, 241, 0.2)',
                borderRadius: '10px',
                color: isNasdaq ? '#22d3ee' : '#818cf8'
              }}>
                <Layers size={24} />
              </div>
              <div>
                <h4 style={{ margin: 0, fontSize: '1.0625rem', color: 'var(--foreground)', fontWeight: 700 }}>
                  {isNasdaq ? '那指科技先鋒篩選機制 (Nasdaq Top 30 High Beta)' : '高波動進攻加權機制 (High Beta Weighting 50)'}
                </h4>
                <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-muted)', marginTop: '0.25rem', maxWidth: '800px' }}>
                  {isNasdaq 
                    ? '於每季季末自 Nasdaq 100 成分股中，回溯過去 252 日相對於 QQQ 之 Beta 波動彈性，挑選進攻爆發力最強的前 30 檔科技與新興產業龍頭，採 Beta 加權並限制個股上限 10% 分散單一風險。'
                    : '於每季（1月、4月、7月、10月）首個交易日回溯過去 252 日報酬，依相對加權指數之 Beta 值排序選取前 50 檔，採 Beta 比例加權並嚴格執行單一持股 30% 與半導體 60% 風控上限。'}
                </p>
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              <div style={{ padding: '6px 14px', background: 'rgba(0,0,0,0.3)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.06)', fontSize: '0.8125rem' }}>
                {isNasdaq ? '成分股規模: 精選科技 30 檔' : '選股機制: 市場 Beta 前 50 檔'}
              </div>
              <div style={{ padding: '6px 14px', background: 'rgba(0,0,0,0.3)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.06)', fontSize: '0.8125rem' }}>
                {isNasdaq ? '風控上限: 單一持股 10%' : '再平衡頻率: 每季定審 (1/4/7/10月)'}
              </div>
            </div>
          </div>
        </section>

        {/* 主要圖表與成分股對比 */}
        <div className="grid-2 gap-8">
          <section className="flex flex-col gap-8">
            <div className="card" style={{ minHeight: '450px' }}>
              <div className="flex justify-between items-center" style={{ marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div>
                  <h3 style={{ margin: 0 }}>指數長期走勢{hasTR ? '（PR／TR）' : '（僅 PR）'}{stats ? ` (${stats.startDate.substring(0, 4)} - 至今)` : ''}</h3>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>支援切換時間區間與基準線</span>
                </div>
                {hasTR ? (
                  <div style={{ display: 'flex', gap: '4px' }} role="group" aria-label="PR TR 口徑切換">
                    {(['PR', 'TR', 'BOTH'] as const).map((b) => (
                      <button key={b} type="button" onClick={() => setBasis(b)}
                        style={{ padding: '6px 14px', minHeight: '36px', fontSize: '0.875rem', fontWeight: 700, borderRadius: '8px', border: '1px solid var(--panel-border)', cursor: 'pointer', background: basis === b ? 'var(--accent)' : 'transparent', color: basis === b ? '#fff' : 'var(--text-muted)' }}>
                        {b === 'BOTH' ? 'PR＋TR 雙線' : b}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="tag" style={{ background: 'rgba(148,163,184,0.15)', color: 'var(--text-muted)' }}>僅 PR 口徑（TR 待補）</span>
                )}
              </div>
              <PerformanceChart
                data={chartData}
                indexName={`${indexName} ${basisLabel}`}
                benchmarkName={benchmarkName}
                showTR={hasTR && basis === 'BOTH'}
                trName={`${indexName} TR`}
              />
              {performanceData.length > 0 && (
              <div className="text-center mt-4" style={{ color: 'var(--accent-secondary)', fontWeight: 600, fontSize: '0.875rem', borderTop: '1px solid var(--panel-border)', paddingTop: '1rem' }}>
                <div style={{ marginBottom: '0.5rem', color: isNasdaq ? '#1e90ff' : '#ff7f50' }}>
                  📅 {indexName}基期：{stats ? `${stats.startDate} = ${stats.startValue.toFixed(2)}` : '—'}{hasTR ? ' · PR／TR 雙口徑（2026-12-19 換重建序列）' : ' · 僅 PR 口徑'}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <span>📡 數據已同步更新至：{performanceData[performanceData.length - 1].date}</span>
                  <button
                    type="button"
                    disabled={performanceData.length === 0}
                    onClick={() =>
                      downloadCsv(
                        performanceData,
                        [
                          { key: 'date', header: '日期' },
                          { key: 'value', header: '指數值PR' },
                          { key: 'value_tr', header: '指數值TR' },
                          { key: 'change_percent', header: '日漲跌幅(%)' },
                          { key: 'benchmark_value', header: '基準值' },
                        ],
                        `${isNasdaq ? 'nasdaq' : 'taiwan'}_leader_strength_index.csv`
                      )
                    }
                    className="btn btn-secondary"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontSize: '0.75rem',
                      padding: '4px 10px',
                      color: 'var(--foreground)',
                    }}
                  >
                    <Download size={14} /> 下載指數值 CSV
                  </button>
                </div>
              </div>
            )}
            </div>

            {/* 逐年表現卡片 */}
            {stats && (
              <div className="card animate-fade">
                <h3 style={{ marginBottom: '1.25rem' }}>逐年表現與牛熊市防禦度 (Annual Returns)</h3>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: '0.75rem' }}>
                  {stats.annualStats.map((yr: any) => (
                    <div key={yr.year} style={{ padding: '0.75rem', backgroundColor: 'var(--background)', borderRadius: '10px', border: '1px solid var(--panel-border)', textAlign: 'center' }}>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{yr.year}</div>
                      <div style={{ fontWeight: 700, fontSize: '1rem', color: yr.return >= 0 ? 'var(--up)' : 'var(--down)', marginTop: '4px' }}>
                        {(yr.return * 100).toFixed(1)}%
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* 即時與歷史成分股權重清單 */}
          <section className="card">
            <div className="flex justify-between items-center" style={{ marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
              <div>
                <h3 style={{ margin: 0 }}>成分股明細與權重</h3>
                <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                  依最新審核權重排序 · 滿倉 100.0%
                </p>
              </div>
              <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
                <span className="tag" style={{ background: 'rgba(255,255,255,0.06)', color: 'var(--foreground)' }}>
                  {constituents.length} 檔標的
                </span>
                <button
                  type="button"
                  disabled={constituents.length === 0}
                  onClick={() =>
                    downloadCsv(
                      constituents,
                      [
                        { key: 'name', header: '名稱' },
                        { key: 'symbol', header: '代號' },
                        { key: 'weight', header: '權重(%)' },
                      ],
                      `${isNasdaq ? 'nasdaq' : 'taiwan'}_leader_strength_constituents.csv`
                    )
                  }
                  className="btn btn-secondary"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    fontSize: '0.75rem',
                    padding: '4px 10px',
                    color: 'var(--foreground)',
                  }}
                >
                  <Download size={14} /> 下載成分股 CSV
                </button>
              </div>
            </div>

            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th style={{ width: '40px' }}>#</th>
                    <th>名稱 / 代號</th>
                    <th style={{ textAlign: 'right' }}>權重 (%)</th>
                  </tr>
                </thead>
                <tbody>
                  {constituents.map((item, idx) => {
                    const cleanSymbol = String(item.symbol || '').replace(/\.TW|\.TWO/g, '');
                    return (
                      <tr key={item.symbol}>
                        <td style={{ color: 'var(--text-muted)', fontSize: '0.75rem', fontWeight: 600 }}>
                          {idx + 1}
                        </td>
                        <td>
                          <div className="flex flex-col">
                            <span style={{ color: 'var(--foreground)', fontWeight: 600 }}>{item.name}</span>
                            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{cleanSymbol}</span>
                          </div>
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 'bold', color: isNasdaq ? '#22d3ee' : '#818cf8', fontSize: '1.0625rem' }}>
                          {(item.weight).toFixed(2)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* 飆股預測量化選股預覽區塊 */}
        <section style={{ marginTop: '3rem' }}>
          <div style={{
            background: 'linear-gradient(135deg, rgba(0, 242, 254, 0.04) 0%, rgba(168, 85, 247, 0.04) 50%, rgba(17, 19, 23, 0.9) 100%)',
            border: '1px solid rgba(0, 242, 254, 0.15)',
            borderRadius: '16px',
            padding: '2.5rem',
            position: 'relative',
            overflow: 'hidden'
          }}>
            <div style={{ position: 'absolute', top: '-60px', right: '-60px', width: '240px', height: '240px', background: 'radial-gradient(circle, rgba(0, 242, 254, 0.06) 0%, transparent 70%)', pointerEvents: 'none' }} />
            <div style={{ position: 'absolute', bottom: '-40px', left: '30%', width: '180px', height: '180px', background: 'radial-gradient(circle, rgba(168, 85, 247, 0.05) 0%, transparent 70%)', pointerEvents: 'none' }} />
            
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1.5rem', position: 'relative', zIndex: 1 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.75rem' }}>
                  <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#00F2FE', boxShadow: '0 0 8px rgba(0,242,254,0.6)', animation: 'pulse 2s ease-in-out infinite' }} />
                  <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#00F2FE', letterSpacing: '0.1em' }}>ALPHAFALCON QUANT ENGINE · AI POWERED</span>
                </div>
                <h2 style={{ fontSize: '1.625rem', fontWeight: 800, color: '#f9fafb', margin: 0, marginBottom: '0.5rem' }}>
                  飆股預測雷達
                </h2>
                <p style={{ color: '#9ca3af', maxWidth: '480px', margin: 0 }}>
                  結合投信鎖碼、VCP波動收縮突破與機器學習三重障礙法（RF · AUC 0.78），每日盤後自動掃描全市場，計算個股未來 6 個月上漲 50% 的量化機率。
                </p>
                <div style={{ display: 'flex', gap: '1rem', marginTop: '1.25rem', flexWrap: 'wrap' }}>
                  {[
                    { label: '風控停損', value: '-15%', color: '#34d399' },
                    { label: '目標報酬', value: '+50%', color: '#f87171' },
                    { label: '預測窗口', value: '6 個月', color: '#a855f7' },
                    { label: '模型精度', value: 'AUC 0.78', color: '#00F2FE' }
                  ].map(item => (
                    <div key={item.label} style={{ padding: '4px 12px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '8px' }}>
                      <span style={{ fontSize: '0.75rem', color: '#9ca3af' }}>{item.label}：</span>
                      <span style={{ fontSize: '0.8125rem', fontWeight: 700, color: item.color }}>{item.value}</span>
                    </div>
                  ))}
                </div>
              </div>
              <a href="/alphafalcon" style={{
                display: 'flex', alignItems: 'center', gap: '10px',
                padding: '0.875rem 1.75rem',
                background: 'linear-gradient(135deg, rgba(0,242,254,0.15) 0%, rgba(168,85,247,0.15) 100%)',
                border: '1px solid rgba(0,242,254,0.3)',
                borderRadius: '12px', color: '#00F2FE', fontWeight: 700,
                fontSize: '0.9375rem', textDecoration: 'none',
                transition: 'all 0.2s ease', whiteSpace: 'nowrap'
              }}>
                <TrendingUp size={18} />
                進入 AI 預測終端
              </a>
            </div>
          </div>
        </section>
      </div>

      <style jsx>{`
        .grid-4 { display: grid; grid-template-columns: repeat(4, 1fr); }
        .grid-2 { display: grid; grid-template-columns: 2fr 1.2fr; }
        .tag { display: flex; align-items: center; gap: 4px; padding: 4px 10px; border-radius: 6px; font-weight: 600; font-size: 0.8125rem; }
        .tag.up { background: rgba(248, 113, 113, 0.18); color: var(--up); }
        .tag.down { background: rgba(52, 211, 153, 0.18); color: var(--down); }
        .table-container { margin-top: 1rem; }
        table { width: 100%; border-collapse: collapse; }
        th { text-align: left; padding: 0.75rem; font-size: 0.75rem; color: var(--text-muted); border-bottom: 1px solid var(--panel-border); }
        td { padding: 0.875rem 0.75rem; border-bottom: 1px solid var(--panel-border); }
        @media (max-width: 1024px) {
          .grid-4 { grid-template-columns: repeat(2, 1fr); }
          .grid-2 { grid-template-columns: 1fr; }
        }
        @media (max-width: 640px) {
          .grid-4 { grid-template-columns: 1fr; }
        }
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        .animate-spin { animation: spin 1s linear infinite; }
      `}</style>
    </main>
  );
}

export default function Home() {
  return (
    <Suspense fallback={<div className="auth-container"><Loader2 className="animate-spin" /></div>}>
      <DashboardContent />
    </Suspense>
  );
}
