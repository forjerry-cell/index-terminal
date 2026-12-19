'use client';
// 指數比較（2026-12-19 改版新增工具）：任選 2–4 條疊圖，起點正規化為 100。
import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import Navbar from '@/components/Navbar';
import { INDEX_CATALOG } from '@/lib/index-catalog';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';

const COLORS = ['#3b82f6', '#f2994a', '#10b981', '#a855f7'];

export default function ComparePage() {
  const [selected, setSelected] = useState<string[]>(['taiwan_high_beta', 'taiwan_momentum_30']);
  const [series, setSeries] = useState<Record<string, any[]>>({});

  useEffect(() => {
    (async () => {
      const out: Record<string, any[]> = {};
      for (const id of selected) {
        const { data } = await supabase.from('index_performance').select('date,value')
          .eq('index_id', id).neq('date', '1900-01-01').order('date', { ascending: true }).limit(5000);
        out[id] = data || [];
      }
      setSeries(out);
    })();
  }, [selected]);

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= 4 ? s : [...s, id]));

  const dates = Array.from(new Set(selected.flatMap((id) => (series[id] || []).map((r) => r.date)))).sort();
  const chartData = dates.map((date) => {
    const row: any = { date };
    selected.forEach((id) => {
      const rows = series[id] || [];
      const base = rows.find((r) => r.date >= (dates[0] || date))?.value;
      const hit = rows.find((r) => r.date === date);
      if (hit && base) row[id] = (hit.value / base) * 100;
    });
    return row;
  });
  const nameOf = (id: string) => INDEX_CATALOG.find((i) => i.indexId === id)?.name || id;

  return (
    <main>
      <Navbar />
      <div className="container" style={{ paddingTop: '1.5rem', paddingBottom: '3rem' }}>
        <h2>指數比較</h2>
        <p>勾選 2–4 條指數疊圖比較（共同起點正規化為 100）。資料未上架的指數不會顯示曲線。</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', margin: '1rem 0' }}>
          {INDEX_CATALOG.map((i) => (
            <label key={i.slug} style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 44, cursor: 'pointer' }}>
              <input type="checkbox" checked={selected.includes(i.indexId)} onChange={() => toggle(i.indexId)} style={{ width: 20, height: 20 }} />
              {i.name}
            </label>
          ))}
        </div>
        <section className="card" style={{ minHeight: 400 }}>
          <ResponsiveContainer width="100%" height={360}>
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="date" tick={{ fontSize: 12 }} minTickGap={60} />
              <YAxis tick={{ fontSize: 12 }} domain={['auto', 'auto']} />
              <Tooltip />
              <Legend />
              {selected.map((id, k) => (
                <Line key={id} type="monotone" dataKey={id} name={nameOf(id)} stroke={COLORS[k]} dot={false} strokeWidth={2} connectNulls />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </section>
      </div>
    </main>
  );
}
