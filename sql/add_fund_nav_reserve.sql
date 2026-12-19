-- 共同基金淨值對照：後端預留（2026-12-19 改版決議，Chiang 指示前端不顯示）
-- 本檔僅供未來啟用時在 Supabase 手動執行；改版第一階段不執行、不建表。
create table if not exists public.fund_nav_history (
  fund_id text not null,
  fund_name text,
  date date not null,
  nav numeric not null,
  created_at timestamptz not null default now(),
  primary key (fund_id, date)
);

create table if not exists public.fund_index_mapping (
  fund_id text not null,
  index_id text not null,
  note text,
  primary key (fund_id, index_id)
);
