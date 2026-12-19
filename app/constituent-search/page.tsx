'use client';
// 成分股查詢（2026-12-19 改版新增工具）：輸入代號，查哪些指數持有與權重（最新一期）。
import { useState } from 'react';
import { supabasePublic as supabase } from '@/lib/supabase-public';
import Navbar from '@/components/Navbar';
import { INDEX_CATALOG } from '@/lib/index-catalog';

export default function ConstituentSearchPage() {
  const [code, setCode] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [busy, setBusy] = useState(false);

  const search = async () => {
    const q = code.trim().toUpperCase();
    if (!q) return;
    setBusy(true);
    const { data } = await supabase.from('index_constituents').select('*')
      .eq('symbol', q).order('date', { ascending: false }).limit(500);
    const latestByIndex = new Map<string, any>();
    (data || []).forEach((r: any) => { if (!latestByIndex.has(r.index_id)) latestByIndex.set(r.index_id, r); });
    setRows(Array.from(latestByIndex.values()));
    setBusy(false);
  };
  const nameOf = (id: string) => INDEX_CATALOG.find((i) => i.indexId === id)?.name || id;

  return (
    <main>
      <Navbar />
      <div className="container" style={{ paddingTop: '1.5rem', paddingBottom: '3rem' }}>
        <h2>成分股查詢</h2>
        <p>輸入股票代號（例：2330），查詢各指數最新一期是否持有與權重。</p>
        <div style={{ display: 'flex', gap: '0.75rem', margin: '1rem 0', maxWidth: 480 }}>
          <input className="input" value={code} onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="股票代號" aria-label="股票代號" />
          <button className="btn" onClick={search} disabled={busy} style={{ minHeight: 44, whiteSpace: 'nowrap' }}>
            {busy ? '查詢中…' : '查詢'}
          </button>
        </div>
        {rows !== null && (
          rows.length ? (
            <section className="card">
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '1rem' }}>
                  <thead><tr>
                    <th style={{ textAlign: 'left', padding: '0.5rem' }}>指數</th>
                    <th style={{ textAlign: 'left', padding: '0.5rem' }}>名稱</th>
                    <th style={{ textAlign: 'right', padding: '0.5rem' }}>權重</th>
                    <th style={{ textAlign: 'right', padding: '0.5rem' }}>資料日期</th>
                  </tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.index_id} style={{ borderTop: '1px solid var(--panel-border)' }}>
                        <td style={{ padding: '0.5rem' }}>{nameOf(r.index_id)}</td>
                        <td style={{ padding: '0.5rem' }}>{r.name}</td>
                        <td className="num" style={{ padding: '0.5rem', textAlign: 'right' }}>{Number(r.weight).toFixed(2)}%</td>
                        <td className="num" style={{ padding: '0.5rem', textAlign: 'right' }}>{r.date}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : <p>查無持有紀錄（或該指數資料尚未上架）。</p>
        )}
      </div>
    </main>
  );
}
