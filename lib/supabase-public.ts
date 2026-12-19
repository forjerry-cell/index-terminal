import { createClient } from '@supabase/supabase-js';

// 公開指數資料專用 client（2026-12-19）：不帶登入 session，固定以 anon 角色讀取。
// 原因：index_performance 等公開表 RLS 允許 anon SELECT，但 authenticated 角色無 policy，
// 使用者登入後 createBrowserClient 會帶 user JWT，反而讀不到資料（首頁卡片全顯示「資料上架準備中」）。
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabasePublic = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: (url: any, opts: any = {}) => {
    // iOS Safari 舊版對 fetch cache 選項支援不一，失敗時退回一般 fetch，避免整頁無資料
    try { return fetch(url, { ...opts, cache: 'no-store' }); }
    catch { const { cache, ...rest } = opts; return fetch(url, rest); }
  } },
});
