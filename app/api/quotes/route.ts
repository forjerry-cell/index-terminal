import { NextRequest, NextResponse } from 'next/server';

// 成分股報價備援（2026-12-19）：Supabase constituent_quotes 尚無資料時，
// 由伺服器端批次抓 Yahoo spark（range=2mo）計算最新價／日漲跌%／近20日報酬%。
// 主來源是每日排程寫入的 constituent_quotes（與指數日期一致、不受 Yahoo 限流影響）；
// 本路由只作備援，結果以 CDN 快取 1 小時，避免每次瀏覽都打 Yahoo。
export const runtime = 'nodejs';

interface Quote { symbol: string; price: number; change_pct: number | null; ret20_pct: number | null; date: string }

async function fetchSpark(tickers: string[]): Promise<Record<string, Quote>> {
  const out: Record<string, Quote> = {};
  for (let i = 0; i < tickers.length; i += 20) {
    const chunk = tickers.slice(i, i + 20);
    const url = `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(chunk.join(','))}&range=2mo&interval=1d`;
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        next: { revalidate: 3600 },
      });
      if (!res.ok) continue;
      const json = await res.json();
      for (const item of json?.spark?.result ?? []) {
        const r = item?.response?.[0];
        const closes: (number | null)[] = r?.indicators?.quote?.[0]?.close ?? [];
        const stamps: number[] = r?.timestamp ?? [];
        const pairs = stamps.map((t, j) => [t, closes[j]] as const).filter(([, c]) => c != null && c > 0);
        if (!pairs.length) continue;
        const last = pairs[pairs.length - 1];
        const prev = pairs.length > 1 ? pairs[pairs.length - 2][1]! : null;
        const ago20 = pairs.length > 20 ? pairs[pairs.length - 21][1]! : null;
        const tz = r?.meta?.exchangeTimezoneName || 'Asia/Taipei';
        const date = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(last[0] * 1000));
        out[item.symbol] = {
          symbol: item.symbol,
          price: last[1]!,
          change_pct: prev ? (last[1]! / prev - 1) * 100 : null,
          ret20_pct: ago20 ? (last[1]! / ago20 - 1) * 100 : null,
          date,
        };
      }
    } catch (e) {
      console.error('quotes spark fetch failed', e);
    }
  }
  return out;
}

export async function GET(req: NextRequest) {
  const market = req.nextUrl.searchParams.get('market') === 'US' ? 'US' : 'TW';
  const symbols = (req.nextUrl.searchParams.get('symbols') || '')
    .split(',').map((s) => s.trim()).filter((s) => /^[A-Za-z0-9.\-]{1,12}$/.test(s)).slice(0, 120);
  if (!symbols.length) return NextResponse.json({ quotes: {} });

  const quotes: Record<string, Quote> = {};
  if (market === 'US') {
    Object.assign(quotes, await fetchSpark(symbols));
  } else {
    const tw = await fetchSpark(symbols.map((s) => `${s}.TW`));
    const missing: string[] = [];
    for (const s of symbols) {
      if (tw[`${s}.TW`]) quotes[s] = { ...tw[`${s}.TW`], symbol: s };
      else missing.push(s);
    }
    if (missing.length) {
      const two = await fetchSpark(missing.map((s) => `${s}.TWO`));
      for (const s of missing) if (two[`${s}.TWO`]) quotes[s] = { ...two[`${s}.TWO`], symbol: s };
    }
  }
  return NextResponse.json(
    { quotes },
    { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' } },
  );
}
