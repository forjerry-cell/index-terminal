import { NextResponse } from 'next/server';

// 台灣加權指數歷史（2026-12-19「指數客製」輪動總開關用）：
// 伺服器端抓 Yahoo ^TWII 日線（10 年），CDN 快取 6 小時。
// 抓取失敗回 502，前端停用總開關並明示，不假裝有資料。
export const runtime = 'nodejs';

export async function GET() {
  try {
    const url = 'https://query1.finance.yahoo.com/v8/finance/chart/%5ETWII?range=10y&interval=1d';
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      next: { revalidate: 21600 },
    });
    if (!res.ok) throw new Error(`yahoo ${res.status}`);
    const json = await res.json();
    const r = json?.chart?.result?.[0];
    const stamps: number[] = r?.timestamp ?? [];
    const closes: (number | null)[] = r?.indicators?.quote?.[0]?.close ?? [];
    const rows = stamps
      .map((t, i) => ({ t, v: closes[i] }))
      .filter((p) => p.v != null && p.v > 0)
      .map((p) => ({
        date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date(p.t * 1000)),
        value: p.v as number,
      }));
    // 同日去重（保留最後一筆）
    const byDate = new Map(rows.map((x) => [x.date, x.value]));
    const out = Array.from(byDate.entries()).sort().map(([date, value]) => ({ date, value }));
    if (out.length < 200) throw new Error('taiex rows insufficient');
    return NextResponse.json(
      { rows: out },
      { headers: { 'Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=86400' } },
    );
  } catch (e) {
    console.error('taiex fetch failed', e);
    return NextResponse.json({ error: 'taiex upstream failed' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
