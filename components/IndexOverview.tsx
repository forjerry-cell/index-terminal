'use client';

// 首頁總覽（2026-12-19）：10 條指數卡片牆，資料讀 Supabase index_performance（PR=value）。
// 無資料者顯示「資料上架準備中」，不放假數字。
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabasePublic as supabase } from '@/lib/supabase-public';
import { INDEX_CATALOG, IndexEntry, NAV_GROUPS } from '@/lib/index-catalog';

interface CardData {
  entry: IndexEntry;
  latest?: number;
  latestDate?: string;
  ret1y?: number;
  maxDD?: number;
  spark?: string;
  up?: boolean;
  failed?: boolean;
}

function sparkPoints(values: number[]): string {
  const pts = values.slice(-250);
  const step = Math.max(1, Math.floor(pts.length / 60));
  const sampled = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
  const min = Math.min(...sampled), max = Math.max(...sampled), range = max - min || 1;
  return sampled.map((v, i) => `${(i / (sampled.length - 1 || 1)) * 100},${34 - ((v - min) / range) * 30}`).join(' ');
}

export default function IndexOverview() {
  const [cards, setCards] = useState<CardData[]>(INDEX_CATALOG.map((entry) => ({ entry })));
  const [loading, setLoading] = useState(true);

  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    // 逐卡載入、逐卡顯示（2026-12-19 iPhone 修正）：手機網路慢時不被最慢一條卡住整頁
    let pending = INDEX_CATALOG.length;
    INDEX_CATALOG.forEach(async (entry) => {
      let card: CardData = { entry, failed: true };
      try {
        const data: any[] = [];
        for (let from = 0; ; from += 1000) {
          const { data: page, error } = await supabase.from('index_performance')
            .select('date,value').eq('index_id', entry.indexId)
            .neq('date', '1900-01-01').order('date', { ascending: true })
            .range(from, from + 999);
          if (error) throw error;
          if (!page || page.length === 0) break;
          data.push(...page);
          if (page.length < 1000) break;
        }
        const values = data.map((r: any) => Number(r.value)).filter((v: number) => v > 0);
        if (values.length) {
          const latest = values[values.length - 1];
          const yearAgo = values[Math.max(0, values.length - 253)];
          let peak = -Infinity, maxDD = 0;
          for (const v of values) { if (v > peak) peak = v; maxDD = Math.min(maxDD, v / peak - 1); }
          card = { entry, latest, latestDate: data[data.length - 1].date,
            ret1y: latest / yearAgo - 1, maxDD, spark: sparkPoints(values), up: latest >= yearAgo };
        }
      } catch (e) { console.error('IndexOverview', entry.indexId, e); }
      if (cancelled) return;
      setCards((prev) => prev.map((c) => c.entry.slug === entry.slug ? card : c));
      if (--pending === 0) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [reloadKey]);

  const pct = (v?: number) => v === undefined ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;

  return (
    <div className="container" style={{ paddingTop: '2.5rem', paddingBottom: '5rem' }}>
      <h1>指數總覽</h1>
      <p style={{ marginBottom: '1.5rem' }}>10 條指數最新值（PR 口徑）、近一年報酬與最大回撤，點卡片進入指數頁。{loading ? '載入中…' : ''}</p>
      {!loading && cards.some((c) => c.failed) && (
        <p><button className="btn btn-secondary" style={{ color: 'var(--foreground)', minHeight: 44 }} onClick={() => setReloadKey((k) => k + 1)}>重新載入資料</button></p>
      )}
      {NAV_GROUPS.map((group) => (
        <section key={group} className={`overview-group group-${group}`} aria-label={group}>
          <h2 className="overview-group-title"><span className="group-dot" aria-hidden="true" />{group}</h2>
          <div className="overview-grid">
            {cards.filter((c) => c.entry.group === group).map(({ entry, latest, latestDate, ret1y, maxDD, spark, up, failed }) => (
              <Link key={entry.slug} href={entry.href} className="card overview-card">
                <div className="overview-meta">
                  <h3>{entry.name}</h3>
                  <span className={`nav-kind ${entry.kind === '主動' ? 'kind-active' : 'kind-passive'}`}>{entry.kind}</span>
                </div>
                {latest === undefined ? (
                  <p style={{ marginTop: '.75rem' }}>{loading ? '載入中…' : '載入失敗，請按上方重新載入'}</p>
                ) : (
                  <>
                    <div className="overview-value">{latest.toLocaleString('zh-TW', { maximumFractionDigits: 2 })}</div>
                    <p style={{ fontSize: '.8125rem' }}>最新值 PR · {latestDate}</p>
                    {spark && (
                      <svg viewBox="0 0 100 36" preserveAspectRatio="none" style={{ width: '100%', height: 44, marginTop: '.5rem' }} aria-hidden="true">
                        <polyline points={spark} fill="none" stroke={up ? 'var(--up)' : 'var(--down)'} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
                      </svg>
                    )}
                    <div className="overview-stats">
                      <div><span>近一年報酬</span><strong className={(ret1y ?? 0) >= 0 ? 'up' : 'down'}>{pct(ret1y)}</strong></div>
                      <div><span>最大回撤</span><strong className="down">{pct(maxDD)}</strong></div>
                    </div>
                  </>
                )}
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
