#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
台股強勢動能指數 (taiwan_momentum_30) 歷史數據回補與對齊腳本
================================================================
背景原因見 AUTOMATION_DOCUMENTATION.md：
1. 2026-10-05 起 Supabase 曾被隨機模擬資料汙染，且 unified_daily_sync.py 漏算 .TWO 上櫃股。
2. 2026-11-20 起 public/taiwan_momentum_30.json 停止更新，導致原版 FTHB 與台灣 50 缺失。
本腳本以 2026-10-02（兩邊完全一致之最後交易日）為基準點，
清除 2026-10-03 之後的錯誤紀錄，重建原版 FTHB 50 檔真實權重並回補至最新交易日，
最後同步寫入 public/taiwan_momentum_30.json 與 Supabase。
"""

import os
import sys
import json
import requests

sys.path.append(os.path.dirname(__file__))
from rebalance_momentum import perform_rebalance
from update_taiwan_momentum_daily import update_daily
from unified_daily_sync import URL, KEY

FALLBACK_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5ub2F6c2hjdWN3amxjY2pxdGtsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY3MDgzNzYsImV4cCI6MjA5MjI4NDM3Nn0.FE-onwhqZNBWWdUBoqD1lR-n5So9PbQ9BvjB9pWCz6g"
CUTOFF_KEEP_DATE = "2026-10-02"


def get_valid_key():
    for k in (KEY, FALLBACK_KEY):
        if not k:
            continue
        r = requests.get(f"{URL}/rest/v1/index_performance?limit=1", headers={"apikey": k, "Authorization": f"Bearer {k}"})
        if r.status_code == 200:
            return k
    return FALLBACK_KEY


def main():
    json_path = os.path.join(os.path.dirname(__file__), "..", "public", "taiwan_momentum_30.json")
    with open(json_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    # 1. 將 JSON performance 截斷至 2026-10-02
    orig_len = len(data["performance"])
    data["performance"] = [p for p in data["performance"] if p["date"] <= CUTOFF_KEEP_DATE]
    print(f"JSON performance 截斷: {orig_len} -> {len(data['performance'])} 筆 (最新: {data['performance'][-1]['date']})")

    # 2. 依 2026-06 定審規則計算原版 FTHB 50 檔真實權重
    _, fthb50 = perform_rebalance("2026-05-31", return_fthb50=True)
    data["fthb50_constituents"] = fthb50
    print(f"已取得原版 FTHB 50 檔成分股: {len(fthb50)} 檔")

    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    # 3. 執行每日更新引擎，從 2026-10-05 回補至最新交易日
    update_daily()

    # 4. 清除 Supabase 中 2026-10-02 之後的舊資料並重新上傳
    valid_key = get_valid_key()
    headers = {
        "apikey": valid_key,
        "Authorization": f"Bearer {valid_key}",
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates",
    }
    del_url = f"{URL}/rest/v1/index_performance?index_id=eq.taiwan_momentum_30&date=gt.{CUTOFF_KEEP_DATE}"
    del_res = requests.delete(del_url, headers=headers)
    print(f"刪除 Supabase 舊資料 (> {CUTOFF_KEEP_DATE}): HTTP {del_res.status_code}")

    with open(json_path, "r", encoding="utf-8") as f:
        updated_data = json.load(f)

    to_upload = [
        {
            "index_id": "taiwan_momentum_30",
            "date": p["date"],
            "value": p["value"],
            "change_percent": p.get("change_percent", 0),
            "benchmark_value": p["benchmark_value"],
        }
        for p in updated_data["performance"]
        if p["date"] > CUTOFF_KEEP_DATE
    ]
    print(f"準備上傳 {len(to_upload)} 筆修正後資料至 Supabase...")
    endpoint = f"{URL}/rest/v1/index_performance?on_conflict=index_id,date"
    res = requests.post(endpoint, headers=headers, json=to_upload)
    print(f"Supabase 上傳結果: HTTP {res.status_code} {res.text[:200]}")
    print("回補與同步完成！")


if __name__ == "__main__":
    main()
