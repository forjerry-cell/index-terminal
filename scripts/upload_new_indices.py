#!/usr/bin/env python3
"""上架新 7 條指數到 Supabase（2026-12-19 改版第二階段）。
需環境變數 SUPABASE_SERVICE_ROLE_KEY（service_role，勿寫入 repo）。
先在 Supabase SQL Editor 執行 repo sql/add_index_value_tr.sql。
用法：SUPABASE_SERVICE_ROLE_KEY=... python3 upload_new_indices.py [--dry-run]
"""
import os, sys, math
import pandas as pd
import requests

U = "https://nnoazshcucwjlccjqtkl.supabase.co/rest/v1"
KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
DRY = "--dry-run" in sys.argv
BASE = os.path.expanduser("~/workspace/goals/investment-strategy-backtesting/files/high-div-index")

# index_id, 名稱, 說明, 績效檔, PR欄, TR欄, 成份檔, 已知PR期末
IDX = [
 ("taiwan_high_beta_active","台灣領航強勢主動指數","主動版：動量篩選、停損、遞補保底、每日上限修剪、現金殘差。",
  "active_refill/high_beta_active_capped_refill_daily_pr_tr.csv","price_index","tr_index",
  "active_refill/high_beta_active_capped_refill_daily_constituents_weights.csv",752.2),
 ("taiwan_high_dividend","台灣高息指數","殖利率排序 30 檔，ROE 成長傾斜加權。",
  "high_div_yield_active_index_20180102_20261214.csv","passive_yieldw_roe_price","passive_yieldw_roe_tr",
  "high_div_passive_yieldw_roe_daily_constituents_weights.csv",302.6),
 ("taiwan_high_dividend_active","台灣高息主動指數","主動版：動量篩選、停損、遞補保底、每日上限修剪、現金殘差。",
  "active_refill/highdiv_active20_roe_capped_refill_daily_pr_tr.csv","price_index","tr_index",
  "active_refill/highdiv_active20_roe_capped_refill_daily_constituents_weights.csv",332.1),
 ("taiwan_hybrid_high_dividend","台灣領航高息混合指數","領航強勢與高息動態配置混合。",
  "hybrid_rebuilt_index_20190701_20261214.csv","hybrid_passive_price","hybrid_passive_tr",
  "hybrid_passive_rebuilt_daily_constituents_weights.csv",453.4),
 ("taiwan_hybrid_high_dividend_active","台灣領航高息混合主動指數","混合主動版：動量篩選、停損、遞補保底、每日上限修剪、現金殘差。",
  "active_refill/hybrid_active_capped_refill_daily_pr_tr.csv","price_index","tr_index",
  "active_refill/hybrid_active_capped_refill_daily_constituents_weights.csv",544.0),
 ("taiwan_hybrid_tw50","台灣領航臺灣50混合指數","領航強勢與臺灣50動態配置混合。",
  "hybrid0050_index_20190701_20261214.csv","hybrid0050_passive_price","hybrid0050_passive_tr",
  "hybrid0050_passive_daily_constituents_weights.csv",457.0),
 ("taiwan_hybrid_tw50_active","台灣領航臺灣50混合主動指數","混合主動版：動量篩選、停損、遞補保底、每日上限修剪、現金殘差。",
  "active_refill/hybrid0050_active_capped_refill_daily_pr_tr.csv","price_index","tr_index",
  "active_refill/hybrid0050_active_capped_refill_daily_constituents_weights.csv",476.2),
]

def post(table, rows, conflict):
    if DRY:
        print(f"  [dry-run] {table} {len(rows)} rows"); return
    H = {"apikey": KEY, "Authorization": f"Bearer {KEY}", "Content-Type": "application/json",
         "Prefer": "resolution=merge-duplicates"}
    for i in range(0, len(rows), 1000):
        r = requests.post(f"{U}/{table}?on_conflict={conflict}", headers=H, json=rows[i:i+1000])
        if r.status_code >= 300:
            raise SystemExit(f"{table} 上傳失敗 {r.status_code}: {r.text[:300]}")
    print(f"  {table} {len(rows)} rows OK")

def main():
    if not KEY and not DRY:
        raise SystemExit("缺 SUPABASE_SERVICE_ROLE_KEY 環境變數")
    for iid, name, desc, pf, prc, trc, cf, known in IDX:
        p = pd.read_csv(os.path.join(BASE, pf), encoding="utf-8-sig")
        final = float(p[prc].iloc[-1])
        assert abs(final - known) < 0.15, f"{iid} 期末 {final} != 已知 {known}"
        rets = p[prc].pct_change().dropna()
        years = len(p) / 252
        cagr = (final / float(p[prc].iloc[0])) ** (1 / years) - 1
        vol = rets.std() * math.sqrt(252)
        dd = float(((p[prc].cummax() - p[prc]) / p[prc].cummax()).max())
        print(f"{iid}: {p.date.iloc[0]}~{p.date.iloc[-1]} PR期末={final:.2f} TR期末={float(p[trc].iloc[-1]):.2f} "
              f"CAGR={cagr:.2%} vol={vol:.2%} MaxDD=-{dd:.2%} Sharpe={cagr/vol:.2f}")
        post("indices", [{"id": iid, "name": name, "description": desc}], "id")
        perf = [{"index_id": iid, "date": d, "value": round(float(v), 4), "value_tr": round(float(t), 4)}
                for d, v, t in zip(p.date, p[prc], p[trc])]
        post("index_performance", perf, "index_id,date")
        c = pd.read_csv(os.path.join(BASE, cf), encoding="utf-8-sig")
        # 歷次成份：只留成份集合或權重變化 >0.5pp 的日期（與 FinQuant 簡化版同慣例），避免每日全量
        keep, prev = [], None
        for d, g in c.groupby("date"):
            cur = dict(zip(g.stock_id.astype(str), g.weight))
            if prev is None or set(cur) != set(prev) or any(abs(cur[k] - prev.get(k, 0)) > 0.005 for k in cur):
                keep.append(d); prev = cur
        c = c[c.date.isin(keep)]
        cons = [{"index_id": iid, "symbol": str(s), "name": n, "weight": round(float(w), 6), "date": d}
                for d, s, n, w in zip(c.date, c.stock_id, c.stock_name, c.weight)]
        print(f"  成份日期 {len(keep)} 期")
        post("index_constituents", cons, "index_id,symbol,date")

if __name__ == "__main__":
    main()
