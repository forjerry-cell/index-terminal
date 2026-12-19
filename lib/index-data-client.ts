// 公開指數資料同源讀取（2026-12-19）：改打本站 /api/index-data，不直連 Supabase。
// 空資料或錯誤一律 throw，讓頁面顯示「載入失敗」而非誤導的「資料上架準備中」。
export async function fetchIndexRows(kind: string, params: Record<string, string> = {}): Promise<any[]> {
  const q = new URLSearchParams({ kind, ...params });
  const res = await fetch(`/api/index-data?${q.toString()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`index-data ${kind} ${res.status}`);
  const json = await res.json();
  if (!Array.isArray(json?.rows)) throw new Error(`index-data ${kind} bad payload`);
  return json.rows;
}
