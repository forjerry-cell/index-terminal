#!/usr/bin/env python3
"""新7條＋台灣領航強勢每日收盤後更新（2026-12-19 改版）。
依 scripts/daily_state.json 的最新成份權重，以 Yahoo close/adj close 延伸 PR/TR；
主動版每日檢查停損(-20%，收盤觸發、次日收盤出場)、上限修剪(單股10%/台積電25%)、
跌破15檔遞補至保底(候選=對應被動指數成份，63日動量排序)。
季換股不自動化：跨季時寄信提醒人工確認，期間沿用舊成份延伸。
環境變數：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY、RESEND_API_KEY(選填)。
用法：python3 scripts/daily_update_new_indices.py [--emit-json out.json] [--no-email]
原因見 AUTOMATION_DOCUMENTATION.md。
"""
import os, sys, json, datetime
import requests

STATE_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "daily_state.json")
NAMES = {"taiwan_high_beta":"台灣領航強勢指數","taiwan_high_beta_active":"台灣領航強勢主動指數",
 "taiwan_high_dividend":"台灣高息指數","taiwan_high_dividend_active":"台灣高息主動指數",
 "taiwan_hybrid_high_dividend":"台灣領航高息混合指數","taiwan_hybrid_high_dividend_active":"台灣領航高息混合主動指數",
 "taiwan_hybrid_tw50":"台灣領航臺灣50混合指數","taiwan_hybrid_tw50_active":"台灣領航臺灣50混合主動指數"}

def fetch_prices(symbols, start):
    """回傳 {symbol: {date: (close, adjclose)}}，.TW 優先、.TWO 備援。"""
    import yfinance as yf
    out = {}
    for suffix in [".TW", ".TWO"]:
        todo = [s for s in symbols if s not in out]
        if not todo: break
        for chunk_start in range(0, len(todo), 30):
         chunk = todo[chunk_start:chunk_start+30]
         tickers = [s + suffix for s in chunk]
         df = yf.download(tickers, start=start, auto_adjust=False, progress=False, group_by="ticker", threads=True)
         for s, t in zip(chunk, tickers):
             try:
                 sub = df[t].dropna(subset=["Close"])
             except Exception:
                 continue
             if len(sub) == 0: continue
             out[s] = {d.strftime("%Y-%m-%d"): (float(r["Close"]), float(r["Adj Close"])) for d, r in sub.iterrows()}
    return out

def waterfill(weights):
    """上限修剪：單股10%、台積電(2330)25%；不可行時現金殘差。回傳 (weights, cash)。"""
    caps = {s: (0.25 if s == "2330" else 0.10) for s in weights}
    if sum(caps.values()) < 1.0:
        return caps, 1.0 - sum(caps.values())
    w = dict(weights)
    for _ in range(100):
        over = {s: w[s] - caps[s] for s in w if w[s] > caps[s] + 1e-12}
        if not over: break
        excess = sum(over.values())
        for s in over: w[s] = caps[s]
        room = {s: caps[s] - w[s] for s in w if caps[s] > w[s]}
        tot = sum(room.values())
        if tot <= 0: break
        for s in room: w[s] += excess * room[s] / tot
    return w, 0.0

def quarter(d): return (d.year, (d.month - 1) // 3)

def main():
    emit = None
    if "--emit-json" in sys.argv: emit = sys.argv[sys.argv.index("--emit-json") + 1]
    state = json.load(open(STATE_PATH, encoding="utf-8"))
    # 往前抓 45 天供成分股報價算近20日報酬（指數延伸仍只處理 > last_date 的日期）
    start = (datetime.date.fromisoformat(min(v["last_date"] for v in state.values()))
             - datetime.timedelta(days=45)).isoformat()
    symbols = sorted({s for v in state.values() for s in v["holdings"]})
    prices = fetch_prices(symbols, start)
    missing = [s for s in symbols if s not in prices]
    events, perf_rows, cons_rows = [], [], []
    # 交易日 = 任一股票有價格且 > 各指數 last_date 的日期聯集
    all_dates = sorted({d for v in prices.values() for d in v})
    for iid, st in state.items():
        dates = [d for d in all_dates if d > st["last_date"]]
        prev_close = {}
        for s in st["holdings"]:
            hist = prices.get(s, {})
            past = [d for d in hist if d <= st["last_date"]]
            if past: prev_close[s] = hist[max(past)]
        for d in dates:
            dt = datetime.date.fromisoformat(d)
            if quarter(dt) != quarter(datetime.date.fromisoformat(st["last_date"])):
                events.append(f"{NAMES[iid]} 跨季({d})：季換股待人工確認，暫沿用舊成份延伸")
                st["stopped"] = []
            # 待出場（昨日觸發停損）於今日收盤出場：先計今日報酬再移除
            rets_pr, rets_tr, ok = {}, {}, True
            for s in list(st["holdings"]):
                hist = prices.get(s, {})
                if d not in hist or s not in prev_close:
                    ok = False; continue
                rets_pr[s] = hist[d][0] / prev_close[s][0] - 1
                rets_tr[s] = hist[d][1] / prev_close[s][1] - 1
            if not rets_pr: continue
            w = {s: st["holdings"][s]["weight"] for s in rets_pr}
            wsum = sum(w.values()) or 1.0
            r_pr = sum(w[s] * rets_pr[s] for s in w) / wsum
            r_tr = sum(w[s] * rets_tr[s] for s in w) / wsum
            st["value"] *= (1 + r_pr); st["value_tr"] *= (1 + r_tr)
            for s in rets_pr:
                st["holdings"][s]["weight"] = w[s] * (1 + rets_pr[s]) / (wsum * (1 + r_pr))
                prev_close[s] = prices[s][d]
            if st["active"]:
                for s in list(st["pending_exits"]):
                    if s in st["holdings"]:
                        del st["holdings"][s]; st["stopped"].append(s)
                        events.append(f"{NAMES[iid]} {d} 停損出場 {s}")
                st["pending_exits"] = []
                tot = sum(h["weight"] for h in st["holdings"].values()) or 1.0
                for h in st["holdings"].values(): h["weight"] /= tot
                for s, h in st["holdings"].items():
                    ep = h.get("entry_price")
                    if ep and s in prices and d in prices[s] and prices[s][d][0] <= ep * 0.8:
                        st["pending_exits"].append(s)
                        events.append(f"{NAMES[iid]} {d} 停損觸發 {s}（次日收盤出場）")
                if len(st["holdings"]) < 15 and st.get("pool"):
                    pool = state[st["pool"]]["holdings"]
                    cand = [s for s in pool if s not in st["holdings"] and s not in st["stopped"]]
                    def mom(s):
                        hist = prices.get(s, {}); ds = sorted(x for x in hist if x <= d)
                        return hist[ds[-1]][0] / hist[ds[-64]][0] - 1 if len(ds) > 63 else -9
                    cand.sort(key=mom, reverse=True)
                    need = st["floor"] - len(st["holdings"])
                    for s in cand[:need]:
                        st["holdings"][s] = {"name": pool[s]["name"], "weight": 0.0,
                                             "entry_price": prices[s][d][0] if s in prices and d in prices[s] else None,
                                             "entry_date": d}
                        events.append(f"{NAMES[iid]} {d} 遞補 {s}")
                    # 遞補以等權注入：新進者各得 1/floor，其餘等比縮放
                    if need > 0:
                        share = min(need, len(cand)) / st["floor"]
                        for s, h in st["holdings"].items():
                            h["weight"] = (1 / st["floor"]) if h["weight"] == 0 else h["weight"] * (1 - share)
                w2, cash = waterfill({s: h["weight"] for s, h in st["holdings"].items()})
                for s in w2: st["holdings"][s]["weight"] = w2[s]
                if cash > 0: events.append(f"{NAMES[iid]} {d} 上限不可行，現金殘差 {cash:.1%}")
            st["last_date"] = d
            perf_rows.append({"index_id": iid, "date": d, "value": round(st["value"], 4), "value_tr": round(st["value_tr"], 4)})
            for s, h in st["holdings"].items():
                # weight 統一存 %（與動能/那指一致）；內部 state 仍為小數
                cons_rows.append({"index_id": iid, "symbol": s, "name": h["name"], "weight": round(h["weight"] * 100, 4), "date": d})
    if missing: events.append(f"缺價格股票：{missing}")
    summary = [f"{NAMES[i]} {v['last_date']} PR={v['value']:.2f} TR={v['value_tr']:.2f} 成份{len(v['holdings'])}檔"
               for i, v in state.items()]
    print("\n".join(summary)); print("\n".join(events) or "無事件")
    if emit:
        json.dump({"perf": perf_rows, "cons": cons_rows, "events": events, "summary": summary},
                  open(emit, "w"), ensure_ascii=False)
        json.dump(state, open(STATE_PATH, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        return
    url = os.environ.get("SUPABASE_URL", "https://nnoazshcucwjlccjqtkl.supabase.co").rstrip("/") + "/rest/v1"
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    H = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json",
         "Prefer": "resolution=merge-duplicates,return=minimal"}
    for table, rows, conflict in [("index_performance", perf_rows, "index_id,date"),
                                   ("index_constituents", cons_rows, "index_id,symbol,date")]:
        for i in range(0, len(rows), 1000):
            r = requests.post(f"{url}/{table}?on_conflict={conflict}", headers=H, json=rows[i:i+1000], timeout=60)
            if r.status_code >= 300: raise SystemExit(f"{table} 寫入失敗 {r.status_code}: {r.text[:200]}")
    # 成分股報價（最新價/日漲跌%/近20日報酬%）寫入 constituent_quotes；
    # 表未建（sql/add_constituent_quotes.sql 未執行）時只警告，不擋指數更新。
    quote_rows = []
    for s in symbols:
        hist = prices.get(s, {})
        ds = sorted(hist)
        if not ds: continue
        last = hist[ds[-1]][0]
        quote_rows.append({
            "market": "TW", "symbol": s, "price": round(last, 4), "date": ds[-1],
            "change_pct": round((last / hist[ds[-2]][0] - 1) * 100, 4) if len(ds) > 1 else None,
            "ret20_pct": round((last / hist[ds[-21]][0] - 1) * 100, 4) if len(ds) > 20 else None,
        })
    try:
        for i in range(0, len(quote_rows), 1000):
            r = requests.post(f"{url}/constituent_quotes?on_conflict=market,symbol",
                              headers=H, json=quote_rows[i:i+1000], timeout=60)
            if r.status_code >= 300:
                print(f"WARN constituent_quotes 寫入失敗 {r.status_code}: {r.text[:200]}")
                break
        else:
            print(f"constituent_quotes 更新 {len(quote_rows)} 檔")
    except Exception as e:
        print(f"WARN constituent_quotes 寫入異常：{e}")
    json.dump(state, open(STATE_PATH, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    if "--no-email" not in sys.argv and os.environ.get("RESEND_API_KEY"):
        body = "每日指數更新完成\n\n" + "\n".join(summary) + "\n\n事件：\n" + ("\n".join(events) or "無")
        requests.post("https://api.resend.com/emails",
                      headers={"Authorization": f"Bearer {os.environ['RESEND_API_KEY']}"},
                      json={"from": "INNOVATION Terminal <onboarding@resend.dev>",
                            "to": ["forjerry@gmail.com"],
                            "subject": f"指數每日更新 {max(v['last_date'] for v in state.values())}",
                            "text": body}, timeout=30)

if __name__ == "__main__":
    main()
