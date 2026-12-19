-- 成分股最新報價（2026-12-19）：指數頁成分股表「最新價／日漲跌%／近20日報酬%」。
-- 每日更新腳本（daily_update_new_indices.py 台股 8 條、unified_daily_sync.py 那指＋強勢動能）
-- 收盤後 upsert；前端以 anon 讀取。表未建時前端自動改走 /api/quotes（Yahoo 備援），
-- 建表後下一次排程即填入，之後以本表為準（與指數資料日期一致、最穩定）。
-- 請在 Supabase SQL Editor 執行一次。
create table if not exists public.constituent_quotes (
  market text not null check (market in ('TW', 'US')),
  symbol text not null,
  price numeric,
  change_pct numeric,
  ret20_pct numeric,
  date date,
  updated_at timestamptz not null default now(),
  primary key (market, symbol)
);

alter table public.constituent_quotes enable row level security;

drop policy if exists "constituent_quotes anon select" on public.constituent_quotes;
create policy "constituent_quotes anon select"
  on public.constituent_quotes for select to anon using (true);

drop policy if exists "constituent_quotes authenticated select" on public.constituent_quotes;
create policy "constituent_quotes authenticated select"
  on public.constituent_quotes for select to authenticated using (true);
