-- 2026-12-19 改版第二階段：index_performance 新增 TR 口徑欄位（PR 存 value，TR 存 value_tr）
ALTER TABLE index_performance ADD COLUMN IF NOT EXISTS value_tr NUMERIC(15, 4);
ALTER TABLE index_performance ALTER COLUMN value TYPE NUMERIC(15, 4);
