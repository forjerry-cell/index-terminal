import { NextRequest, NextResponse } from 'next/server';

// 公開指數資料同源代理（2026-12-19 iPhone 無資料修正）：
// 瀏覽器不再直連 Supabase，改打本站 /api/index-data，由伺服器端以 anon key 讀取。
// 原因：iOS Safari 上直連 supabase.co 曾整頁無資料（且舊 JS 快取時錯誤被吞成「資料上架準備中」）；
// 同源請求不受跨網域/RLS session 影響，錯誤也明確回 502 讓前端顯示載入失敗而非假裝未上架。
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_IDS = new Set([
  'taiwan_high_beta', 'taiwan_momentum_30', 'nasdaq_high_beta',
  'taiwan_high_beta_active', 'taiwan_high_dividend', 'taiwan_high_dividend_active',
  'taiwan_hybrid_high_dividend', 'taiwan_hybrid_high_dividend_active',
  'taiwan_hybrid_tw50', 'taiwan_hybrid_tw50_active',
]);

function supaBase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('supabase env missing');
  return { url: url.replace(/\/$/, ''), key };
}

async function fetchAll(path: string): Promise<any[]> {
  const { url, key } = supaBase();
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${url}/rest/v1/${path}`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Range: `${from}-${from + 999}`,
        'Range-Unit': 'items',
      },
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`supabase ${res.status}`);
    const page = await res.json();
    if (!Array.isArray(page) || page.length === 0) break;
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return rows;
}

export async function GET(req: NextRequest) {
  const kind = req.nextUrl.searchParams.get('kind') || '';
  const id = req.nextUrl.searchParams.get('index_id') || '';
  try {
    let rows: any[];
    if (kind === 'search') {
      const symbol = (req.nextUrl.searchParams.get('symbol') || '').trim().toUpperCase();
      if (!/^[A-Z0-9.\-]{1,12}$/.test(symbol)) return NextResponse.json({ rows: [] });
      rows = await fetchAll(`index_constituents?select=*&symbol=eq.${encodeURIComponent(symbol)}&order=date.desc&limit=500`);
    } else {
      if (!ALLOWED_IDS.has(id)) return NextResponse.json({ error: 'unknown index_id' }, { status: 400 });
      if (kind === 'perf') {
        rows = await fetchAll(`index_performance?select=*&index_id=eq.${id}&date=neq.1900-01-01&order=date.asc`);
      } else if (kind === 'consts') {
        rows = await fetchAll(`index_constituents?select=*&index_id=eq.${id}&order=date.desc,weight.desc&limit=200`);
      } else if (kind === 'history') {
        rows = await fetchAll(`index_constituents?select=*&index_id=eq.${id}&order=date.desc,weight.desc`);
      } else if (kind === 'quotes') {
        const market = req.nextUrl.searchParams.get('market') === 'US' ? 'US' : 'TW';
        const symbols = (req.nextUrl.searchParams.get('symbols') || '')
          .split(',').map((s) => s.trim()).filter((s) => /^[A-Za-z0-9.\-]{1,12}$/.test(s)).slice(0, 120);
        if (!symbols.length) return NextResponse.json({ rows: [] });
        rows = await fetchAll(`constituent_quotes?select=symbol,price,change_pct,ret20_pct,date&market=eq.${market}&symbol=in.(${symbols.map(encodeURIComponent).join(',')})`);
      } else {
        return NextResponse.json({ error: 'unknown kind' }, { status: 400 });
      }
    }
    return NextResponse.json({ rows }, {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
    });
  } catch (e) {
    console.error('index-data proxy failed', kind, id, e);
    return NextResponse.json({ error: 'upstream failed' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
