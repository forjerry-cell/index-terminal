-- 「指數客製」頁（2026-12-19）：CSV 匯入指數與輪動情境儲存。
-- 請在 Supabase SQL Editor 執行一次。未建表前頁面自動改存瀏覽器（localStorage），
-- 建表後匯入/情境改存本表（跨裝置、可稽核、軟刪除）。
-- 讀取：anon/authenticated 可讀（比照公開指數）；寫入：僅 profiles.is_admin 的管理員。
-- 管理員欄位與站長授權（profiles 原無 is_admin 欄位，導致站長被擋）
alter table public.profiles add column if not exists is_admin boolean not null default false;
update public.profiles set is_admin = true where notification_email = 'forjerry@gmail.com';

create table if not exists public.custom_indices (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  index_type text not null check (index_type in ('混合', '高息', '領航')),
  basis text not null check (basis in ('PR', 'TR', 'both')),
  source text not null default 'csv',
  uploaded_by uuid,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.custom_index_performance (
  custom_index_id uuid not null references public.custom_indices(id) on delete cascade,
  date date not null,
  value numeric,
  value_tr numeric,
  primary key (custom_index_id, date)
);

create table if not exists public.custom_scenarios (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  candidate_ids jsonb not null,
  basis text not null check (basis in ('PR', 'TR')),
  params jsonb not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

alter table public.custom_indices enable row level security;
alter table public.custom_index_performance enable row level security;
alter table public.custom_scenarios enable row level security;

-- 讀取公開
drop policy if exists "custom_indices select" on public.custom_indices;
create policy "custom_indices select" on public.custom_indices
  for select to anon, authenticated using (true);
drop policy if exists "custom_index_performance select" on public.custom_index_performance;
create policy "custom_index_performance select" on public.custom_index_performance
  for select to anon, authenticated using (true);
drop policy if exists "custom_scenarios select" on public.custom_scenarios;
create policy "custom_scenarios select" on public.custom_scenarios
  for select to anon, authenticated using (true);

-- 寫入僅管理員（profiles.is_admin）
drop policy if exists "custom_indices admin write" on public.custom_indices;
create policy "custom_indices admin write" on public.custom_indices
  for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin));
drop policy if exists "custom_index_performance admin write" on public.custom_index_performance;
create policy "custom_index_performance admin write" on public.custom_index_performance
  for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin));
drop policy if exists "custom_scenarios admin write" on public.custom_scenarios;
create policy "custom_scenarios admin write" on public.custom_scenarios
  for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin));
