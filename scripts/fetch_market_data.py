#!/usr/bin/env python3
import argparse
import csv
import json
import math
import os
import smtplib
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from email.message import EmailMessage
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUT_PATH = ROOT / "data" / "market-data.json"
ALERT_CONFIG_PATH = ROOT / "alerts.config.json"
ALERT_STATE_PATH = ROOT / "data" / "alert-state.json"
START = "20150101"
END = "20991231"


HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
    ),
    "Accept": "application/json,text/csv,text/plain,*/*",
}


SERIES_META = {
    "acri": {"label": "ACRI 积分", "primary": True, "unit": "分"},
    "windAllA": {"label": "中证全指(全A替代)", "primary": False, "unit": "标准化"},
    "csi300": {"label": "沪深300", "primary": False, "unit": "标准化"},
    "chinext": {"label": "创业板指", "primary": False, "unit": "标准化"},
    "star50": {"label": "科创50", "primary": False, "unit": "标准化"},
    "ncri": {"label": "NCRI 积分", "primary": True, "unit": "分"},
    "nasdaq": {"label": "纳斯达克100", "primary": False, "unit": "标准化"},
    "sp500": {"label": "标普500", "primary": False, "unit": "标准化"},
    "bitcoin": {"label": "比特币", "primary": False, "unit": "标准化"},
}

DEFAULT_ALERT_RULES = [
    {"id": "buy", "label": "买入区间", "message": "处于买入区间", "min": 0, "max": 20},
    {"id": "sell", "label": "卖出区间", "message": "处于卖出区间", "min": 80, "max": 100},
]


def fetch_text(url, headers=None, timeout=45, retries=2):
    merged_headers = dict(HEADERS)
    if headers:
        merged_headers.update(headers)
    req = urllib.request.Request(url, headers=merged_headers)
    last_error = None
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8-sig")
        except Exception as error:
            last_error = error
            if attempt >= retries:
                break
            time.sleep(1.5 * (attempt + 1))
    raise last_error


def fetch_json(url, headers=None, timeout=45):
    return json.loads(fetch_text(url, headers=headers, timeout=timeout))


def to_float(value):
    if value in (None, "", "-", "--", "."):
        return None
    try:
        number = float(str(value).replace(",", "").replace("$", ""))
    except ValueError:
        return None
    if math.isnan(number) or math.isinf(number):
        return None
    return number


def parse_date(value):
    text = str(value).strip()
    if not text:
        return None
    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%Y%m%d", "%m/%d/%Y"):
        try:
            return datetime.strptime(text[:10], fmt).date().isoformat()
        except ValueError:
            pass
    return None


def normalize(values):
    clean = [v for v in values if v is not None]
    if not clean:
        return [None for _ in values]
    low, high = min(clean), max(clean)
    if high == low:
        return [50 if v is not None else None for v in values]
    return [round((v - low) / (high - low) * 100, 2) if v is not None else None for v in values]


def percentile_score(values, reverse=False):
    clean = sorted(v for v in values if v is not None)
    if not clean:
        return [None for _ in values]
    out = []
    for value in values:
        if value is None:
            out.append(None)
            continue
        rank = sum(1 for item in clean if item <= value) / len(clean) * 100
        out.append(round(100 - rank if reverse else rank, 2))
    return out


def ema(values, alpha=0.18):
    out = []
    last = None
    for value in values:
        if value is None:
            out.append(last)
            continue
        last = value if last is None else alpha * value + (1 - alpha) * last
        out.append(round(last, 2))
    return out


def rolling_mean(values, window):
    out = []
    queue = []
    total = 0.0
    for value in values:
        queue.append(value)
        if value is not None:
            total += value
        if len(queue) > window:
            old = queue.pop(0)
            if old is not None:
                total -= old
        count = sum(1 for item in queue if item is not None)
        out.append(total / count if count else None)
    return out


def pct_change(values, lookback):
    out = []
    for i, value in enumerate(values):
        if value is None or i < lookback or values[i - lookback] in (None, 0):
            out.append(None)
        else:
            out.append((value / values[i - lookback] - 1) * 100)
    return out


def max_drawdown_from_high(values, window):
    out = []
    for i, value in enumerate(values):
        if value is None:
            out.append(None)
            continue
        start = max(0, i - window + 1)
        clean = [item for item in values[start : i + 1] if item is not None]
        high = max(clean) if clean else value
        out.append((value / high - 1) * 100 if high else None)
    return out


def forward_fill_map(date_list, series_map):
    out = []
    last = None
    for current_date in date_list:
        if current_date in series_map and series_map[current_date] is not None:
            last = series_map[current_date]
        out.append(last)
    return out


def series_payload(series_id, values):
    meta = SERIES_META[series_id]
    return {
        "id": series_id,
        "label": meta["label"],
        "primary": meta["primary"],
        "unit": meta["unit"],
        "values": [round(v, 2) if isinstance(v, (int, float)) else None for v in values],
    }


def eastmoney_index_daily(secid):
    params = {
        "secid": secid,
        "fields1": "f1,f2,f3,f4,f5,f6",
        "fields2": "f51,f52,f53,f54,f55,f56,f57",
        "klt": "101",
        "fqt": "1",
        "beg": START,
        "end": END,
    }
    url = "https://push2his.eastmoney.com/api/qt/stock/kline/get?" + urllib.parse.urlencode(params)
    data = fetch_json(url, headers={"Referer": "https://quote.eastmoney.com/"})
    klines = data.get("data", {}).get("klines") or []
    result = {}
    for line in klines:
        parts = line.split(",")
        if len(parts) >= 3:
            day = parse_date(parts[0])
            close = to_float(parts[2])
            if day and close is not None:
                result[day] = close
    if not result:
        raise RuntimeError(f"Eastmoney returned empty data for {secid}")
    return result


def tencent_index_daily(symbol, limit=1600):
    params = {"param": f"{symbol},day,,,{limit},qfq"}
    url = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?" + urllib.parse.urlencode(params)
    data = fetch_json(url, headers={"Referer": "https://gu.qq.com/"})
    block = data.get("data", {}).get(symbol, {})
    rows = block.get("qfqday") or block.get("day") or []
    result = {}
    for row in rows:
        if len(row) >= 3:
            day = parse_date(row[0])
            close = to_float(row[2])
            if day and close is not None:
                result[day] = close
    if not result:
        raise RuntimeError(f"Tencent returned empty data for {symbol}")
    return result


def nasdaq_historical(symbol, assetclass, start="2015-01-01"):
    start_date = datetime.fromisoformat(start).date()
    end_date = date.today() + timedelta(days=1)
    params = {
        "assetclass": assetclass,
        "fromdate": start_date.isoformat(),
        "todate": end_date.isoformat(),
        "limit": "9999",
    }
    url = f"https://api.nasdaq.com/api/quote/{urllib.parse.quote(symbol, safe='')}/historical?"
    data = fetch_json(
        url + urllib.parse.urlencode(params),
        headers={
            "Accept": "application/json",
            "Referer": "https://www.nasdaq.com/",
            "Origin": "https://www.nasdaq.com",
        },
        timeout=45,
    )
    rows = (((data or {}).get("data") or {}).get("tradesTable") or {}).get("rows") or []
    result = {}
    for row in rows:
        day = parse_date(row.get("date"))
        close = to_float(row.get("close"))
        if day and close is not None:
            result[day] = close
    if not result:
        raise RuntimeError(f"Nasdaq returned empty historical data for {symbol}")
    return result


def csindex_perf(index_code):
    params = {
        "indexCode": index_code,
        "startDate": START,
        "endDate": datetime.now().strftime("%Y%m%d"),
    }
    url = "https://www.csindex.com.cn/csindex-home/perf/index-perf?" + urllib.parse.urlencode(params)
    data = fetch_json(url, headers={"Referer": "https://www.csindex.com.cn/"})
    rows = data.get("data") or []
    close_map = {}
    pe_map = {}
    for row in rows:
        if isinstance(row, dict):
            day = parse_date(row.get("tradeDate"))
            close = to_float(row.get("close"))
            pe_ttm = to_float(row.get("peg") or row.get("pe") or row.get("peTtm"))
        else:
            if len(row) < 16:
                continue
            day = parse_date(row[0])
            close = to_float(row[9])
            pe_ttm = to_float(row[15])
        if day and close is not None:
            close_map[day] = close
        if day and pe_ttm is not None and pe_ttm > 0:
            pe_map[day] = pe_ttm
    if not close_map:
        raise RuntimeError(f"CSIndex returned empty price data for {index_code}")
    return close_map, pe_map


def eastmoney_bond_yields(start_date="20150101"):
    url = "https://datacenter.eastmoney.com/api/data/get"
    params = {
        "type": "RPTA_WEB_TREASURYYIELD",
        "sty": "ALL",
        "st": "SOLAR_DATE",
        "sr": "-1",
        "token": "894050c76af8597a853f5b408b759f5d",
        "p": "1",
        "ps": "500",
        "pageNo": "1",
        "pageNum": "1",
    }
    first = fetch_json(url + "?" + urllib.parse.urlencode(params), headers={"Referer": "https://data.eastmoney.com/"})
    pages = first.get("result", {}).get("pages", 1)
    out = {}
    min_date = datetime.strptime(start_date, "%Y%m%d").date()
    for page in range(1, pages + 1):
        params.update({"p": str(page), "pageNo": str(page), "pageNum": str(page)})
        data = fetch_json(url + "?" + urllib.parse.urlencode(params), headers={"Referer": "https://data.eastmoney.com/"})
        rows = data.get("result", {}).get("data") or []
        stop = False
        for row in rows:
            day = parse_date(row.get("SOLAR_DATE"))
            value = to_float(row.get("EMM00166466"))
            if day and value is not None:
                out[day] = value
                if datetime.strptime(day, "%Y-%m-%d").date() < min_date:
                    stop = True
        if stop:
            break
    if not out:
        raise RuntimeError("Eastmoney returned empty treasury-yield data")
    return out


def yahoo_chart(symbol, start="2015-01-01"):
    start_dt = datetime.fromisoformat(start).replace(tzinfo=timezone.utc)
    end_dt = datetime.now(timezone.utc) + timedelta(days=1)
    params = {
        "period1": str(int(start_dt.timestamp())),
        "period2": str(int(end_dt.timestamp())),
        "interval": "1d",
        "events": "history",
        "includeAdjustedClose": "true",
    }
    encoded_symbol = urllib.parse.quote(symbol, safe="")
    query = urllib.parse.urlencode(params)
    errors = []
    data = None
    for host in ("query2.finance.yahoo.com", "query1.finance.yahoo.com"):
        url = f"https://{host}/v8/finance/chart/{encoded_symbol}?{query}"
        try:
            data = fetch_json(url, headers={"Referer": "https://finance.yahoo.com/"}, timeout=45)
            break
        except Exception as error:
            errors.append(f"{host}: {error}")
            time.sleep(2)
    if data is None:
        raise RuntimeError(f"Yahoo failed for {symbol}; " + " | ".join(errors))
    result = (data.get("chart", {}).get("result") or [None])[0]
    if not result:
        error = data.get("chart", {}).get("error") or {}
        raise RuntimeError(f"Yahoo returned empty data for {symbol}: {error}")

    timestamps = result.get("timestamp") or []
    indicators = result.get("indicators") or {}
    quote = (indicators.get("quote") or [{}])[0]
    closes = quote.get("close") or []
    adjcloses = (indicators.get("adjclose") or [{}])[0].get("adjclose") or []
    out = {}
    for i, timestamp in enumerate(timestamps):
        value = adjcloses[i] if i < len(adjcloses) and adjcloses[i] is not None else closes[i] if i < len(closes) else None
        value = to_float(value)
        if value is None:
            continue
        day = datetime.fromtimestamp(timestamp, tz=timezone.utc).date().isoformat()
        out[day] = value
    if not out:
        raise RuntimeError(f"Yahoo returned empty data for {symbol}")
    return out


def fred_csv(series_id):
    url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={urllib.parse.quote(series_id)}"
    text = fetch_text(url, headers={"Referer": "https://fred.stlouisfed.org/"})
    rows = csv.DictReader(text.splitlines())
    out = {}
    for row in rows:
        day = parse_date(row.get("observation_date"))
        value = to_float(row.get(series_id))
        if day and value is not None:
            out[day] = value
    if not out:
        raise RuntimeError(f"FRED returned empty data for {series_id}")
    return out


def cboe_vix_csv():
    url = "https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv"
    text = fetch_text(url, headers={"Referer": "https://www.cboe.com/"})
    rows = csv.DictReader(text.splitlines())
    out = {}
    for row in rows:
        lower = {key.lower(): value for key, value in row.items()}
        day = parse_date(lower.get("date"))
        value = to_float(lower.get("close"))
        if day and value is not None:
            out[day] = value
    if not out:
        raise RuntimeError("Cboe returned empty VIX data")
    return out


def binance_btc_daily(start="2015-01-01"):
    out = {}
    start_dt = datetime.fromisoformat(start).replace(tzinfo=timezone.utc)
    end_dt = datetime.now(timezone.utc)
    cursor = start_dt
    while cursor < end_dt:
        params = {
            "symbol": "BTCUSDT",
            "interval": "1d",
            "limit": "1000",
            "startTime": str(int(cursor.timestamp() * 1000)),
        }
        url = "https://api.binance.com/api/v3/klines?" + urllib.parse.urlencode(params)
        rows = fetch_json(url, headers={"Referer": "https://www.binance.com/"})
        if not rows:
            break
        last_open = None
        for row in rows:
            opened = datetime.fromtimestamp(row[0] / 1000, tz=timezone.utc)
            day = opened.date().isoformat()
            close = to_float(row[4])
            if close is not None:
                out[day] = close
            last_open = opened
        next_cursor = (last_open or cursor) + timedelta(days=1)
        if next_cursor <= cursor:
            break
        cursor = next_cursor
        time.sleep(0.12)
    if not out:
        raise RuntimeError("Binance returned empty BTC data")
    return out


def coingecko_btc_daily(days=365):
    params = {
        "vs_currency": "usd",
        "days": str(days),
        "interval": "daily",
    }
    url = "https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?" + urllib.parse.urlencode(params)
    data = fetch_json(url, headers={"Referer": "https://www.coingecko.com/"}, timeout=45)
    out = {}
    for timestamp_ms, price in data.get("prices", []):
        day = datetime.fromtimestamp(timestamp_ms / 1000, tz=timezone.utc).date().isoformat()
        value = to_float(price)
        if value is not None:
            out[day] = value
    if not out:
        raise RuntimeError("CoinGecko returned empty BTC data")
    return out


def build_cn_dataset():
    print("Fetching CN: CSIndex 000985 / 000300 / 000688 ...", flush=True)
    all_a_close, all_a_pe = csindex_perf("000985")
    csi300_close, csi300_pe = csindex_perf("000300")
    star50_close, _ = csindex_perf("000688")
    print("Fetching CN: Eastmoney ChiNext and China 10Y yield ...", flush=True)
    try:
        chinext_close = eastmoney_index_daily("0.399006")
    except Exception as error:
        print(f"Eastmoney ChiNext failed, falling back to Tencent: {error}", flush=True)
        chinext_close = tencent_index_daily("sz399006")
    cn10y = eastmoney_bond_yields(START)

    dates = sorted(all_a_close.keys())
    all_a_values = forward_fill_map(dates, all_a_close)
    pe_values = forward_fill_map(dates, all_a_pe)
    cn10y_values = forward_fill_map(dates, cn10y)

    equity_bond = []
    for pe, bond_yield in zip(pe_values, cn10y_values):
        if pe and bond_yield is not None:
            equity_bond.append(100 / pe - bond_yield)
        else:
            equity_bond.append(None)

    acri = ema(percentile_score(equity_bond, reverse=True), alpha=0.16)

    return {
        "dates": dates,
        "series": [
            series_payload("acri", acri),
            series_payload("windAllA", normalize(all_a_values)),
            series_payload("csi300", normalize(forward_fill_map(dates, csi300_close))),
            series_payload("chinext", normalize(forward_fill_map(dates, chinext_close))),
            series_payload("star50", normalize(forward_fill_map(dates, star50_close))),
        ],
        "raw": {
            "proxy": "中证全指 000985.CSI",
            "latest_pe_ttm": next((v for v in reversed(pe_values) if v is not None), None),
            "latest_cn10y": next((v for v in reversed(cn10y_values) if v is not None), None),
            "latest_equity_bond_spread": next((v for v in reversed(equity_bond) if v is not None), None),
        },
    }


def build_us_dataset():
    print("Fetching US: Nasdaq NDX / SPY / HYG / IEF / SHY ...", flush=True)
    nasdaq100 = nasdaq_historical("NDX", "index")
    time.sleep(0.5)
    sp500 = nasdaq_historical("SPY", "etf")
    time.sleep(0.5)
    hyg = nasdaq_historical("HYG", "etf")
    time.sleep(0.5)
    ief = nasdaq_historical("IEF", "etf")
    time.sleep(0.5)
    shy = nasdaq_historical("SHY", "etf")
    print("Fetching US: Cboe VIX and Binance/CoinGecko/BITO BTC ...", flush=True)
    vix = cboe_vix_csv()
    btc_source = "Binance BTCUSDT"
    try:
        btc = binance_btc_daily()
    except Exception as error:
        print(f"Binance BTC failed, falling back to CoinGecko: {error}", flush=True)
        try:
            btc = coingecko_btc_daily()
            btc_source = "CoinGecko BTC/USD"
        except Exception as coingecko_error:
            print(f"CoinGecko BTC failed, falling back to Nasdaq BITO ETF: {coingecko_error}", flush=True)
            btc = nasdaq_historical("BITO", "etf")
            btc_source = "Nasdaq BITO ETF proxy"
        if len(btc) < 700:
            print("CoinGecko BTC history is shorter than the 3Y chart; using Nasdaq BITO ETF proxy.", flush=True)
            btc = nasdaq_historical("BITO", "etf")
            btc_source = "Nasdaq BITO ETF proxy"

    dates = sorted(nasdaq100.keys())
    ndx_values = forward_fill_map(dates, nasdaq100)
    spx_values = forward_fill_map(dates, sp500)
    hyg_values = forward_fill_map(dates, hyg)
    ief_values = forward_fill_map(dates, ief)
    shy_values = forward_fill_map(dates, shy)
    curve_values = [
        long_bond / short_bond if long_bond is not None and short_bond not in (None, 0) else None
        for long_bond, short_bond in zip(ief_values, shy_values)
    ]
    vix_values = forward_fill_map(dates, vix)

    ndx_percentile = percentile_score(ndx_values)
    ma200 = rolling_mean(ndx_values, 200)
    dist200 = [
        (price / avg - 1) * 100 if price is not None and avg not in (None, 0) else None
        for price, avg in zip(ndx_values, ma200)
    ]
    dist_score = percentile_score(dist200)
    rate_score = percentile_score(ief_values, reverse=True)
    curve_risk = percentile_score(curve_values, reverse=True)
    hy_change = pct_change(hyg_values, 63)
    credit_score = percentile_score(hy_change, reverse=True)
    vix_complacency = percentile_score(vix_values, reverse=True)
    drawdown = max_drawdown_from_high(ndx_values, 252)
    drawdown_relief = [min(abs(v), 35) / 35 * 28 if v is not None and v < -8 else 0 for v in drawdown]

    ncri = []
    for parts in zip(ndx_percentile, dist_score, rate_score, curve_risk, credit_score, vix_complacency, drawdown_relief):
        usable = [item for item in parts[:6] if item is not None]
        if len(usable) < 4:
            ncri.append(None)
            continue
        score = (
            (parts[0] or 50) * 0.26
            + (parts[1] or 50) * 0.18
            + (parts[2] or 50) * 0.12
            + (parts[3] or 50) * 0.16
            + (parts[4] or 50) * 0.14
            + (parts[5] or 50) * 0.14
            - (parts[6] or 0)
        )
        ncri.append(round(max(0, min(100, score)), 2))

    ncri = ema(ncri, alpha=0.13)

    return {
        "dates": dates,
        "series": [
            series_payload("ncri", ncri),
            series_payload("nasdaq", normalize(ndx_values)),
            series_payload("sp500", normalize(spx_values)),
            series_payload("bitcoin", normalize(forward_fill_map(dates, btc))),
        ],
        "raw": {
            "latest_ief": next((v for v in reversed(ief_values) if v is not None), None),
            "latest_ief_shy": next((v for v in reversed(curve_values) if v is not None), None),
            "latest_hyg": next((v for v in reversed(hyg_values) if v is not None), None),
            "latest_vix": next((v for v in reversed(vix_values) if v is not None), None),
            "btc_source": btc_source,
        },
    }


def latest_number(values):
    for value in reversed(values):
        if isinstance(value, (int, float)) and not math.isnan(value):
            return value
    return None


def load_json_file(path, default):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def load_alert_config(path):
    config = load_json_file(path, {})
    config.setdefault("rules", DEFAULT_ALERT_RULES)
    config.setdefault("markets", ["acri", "ncri"])
    config.setdefault("dedupe", True)
    config.setdefault("subject_prefix", "市场温度提醒")
    config.setdefault("recipients", [])
    return config


def alert_metrics(payload):
    specs = [
        ("cn", "acri", "A股 ACRI"),
        ("us", "ncri", "美股 NCRI"),
    ]
    metrics = []
    for market_key, series_id, label in specs:
        series = next((item for item in payload[market_key]["series"] if item["id"] == series_id), None)
        if not series:
            continue
        score = latest_number(series["values"])
        if score is None:
            continue
        metrics.append(
            {
                "id": series_id,
                "label": label,
                "score": round(score, 2),
                "date": payload[market_key]["dates"][-1],
            }
        )
    return metrics


def triggered_alerts(payload, config):
    allowed_markets = set(config.get("markets") or ["acri", "ncri"])
    alerts = []
    for metric in alert_metrics(payload):
        if metric["id"] not in allowed_markets:
            continue
        for rule in config.get("rules", DEFAULT_ALERT_RULES):
            low = to_float(rule.get("min"))
            high = to_float(rule.get("max"))
            if low is None or high is None:
                continue
            if low <= metric["score"] <= high:
                alerts.append(
                    {
                        "metric": metric,
                        "rule": rule,
                        "key": f'{metric["date"]}:{metric["id"]}:{rule.get("id", rule.get("label", "rule"))}',
                    }
                )
    return alerts


def filter_unsent_alerts(alerts, state_path, dedupe=True):
    if not dedupe:
        return alerts, {"sent_keys": []}
    state = load_json_file(state_path, {"sent_keys": []})
    sent_keys = set(state.get("sent_keys", []))
    return [alert for alert in alerts if alert["key"] not in sent_keys], state


def mark_alerts_sent(alerts, state_path, state):
    sent_keys = list(dict.fromkeys([*state.get("sent_keys", []), *(alert["key"] for alert in alerts)]))
    state_path.parent.mkdir(parents=True, exist_ok=True)
    state_path.write_text(json.dumps({"sent_keys": sent_keys[-500:]}, ensure_ascii=False, indent=2), encoding="utf-8")


def email_settings(config):
    smtp_config = config.get("smtp", {})
    recipients = config.get("recipients") or [item.strip() for item in os.getenv("ALERT_TO", "").split(",") if item.strip()]
    return {
        "host": smtp_config.get("host") or os.getenv("SMTP_HOST"),
        "port": int(smtp_config.get("port") or os.getenv("SMTP_PORT", "587")),
        "user": smtp_config.get("user") or os.getenv("SMTP_USER"),
        "password": smtp_config.get("password") or os.getenv("SMTP_PASSWORD"),
        "sender": smtp_config.get("from") or os.getenv("SMTP_FROM") or smtp_config.get("user") or os.getenv("SMTP_USER"),
        "use_tls": str(smtp_config.get("use_tls", os.getenv("SMTP_USE_TLS", "true"))).lower() != "false",
        "recipients": recipients,
    }


def build_alert_email(alerts, config):
    subject_bits = [f'{alert["metric"]["label"]} {alert["rule"].get("label", "")}'.strip() for alert in alerts]
    subject = f'{config.get("subject_prefix", "市场温度提醒")}：{"、".join(subject_bits)}'
    lines = [
        "以下市场温度积分进入你设定的提醒区间：",
        "",
    ]
    for alert in alerts:
        metric = alert["metric"]
        rule = alert["rule"]
        lines.append(
            f'- {metric["label"]}: {metric["score"]:.0f} 分，{rule.get("message", rule.get("label", "触发提醒"))} '
            f'({rule.get("min")}-{rule.get("max")})，数据日期 {metric["date"]}'
        )
    lines.extend(["", "本邮件由股债周期温度计每日更新脚本自动发送。"])
    return subject, "\n".join(lines)


def send_email(subject, body, settings):
    missing = [key for key in ("host", "sender") if not settings.get(key)]
    if missing:
        raise RuntimeError(f"Missing email setting(s): {', '.join(missing)}")
    if not settings["recipients"]:
        raise RuntimeError("Missing recipients. Set recipients in alerts.config.json or ALERT_TO.")

    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = settings["sender"]
    message["To"] = ", ".join(settings["recipients"])
    message.set_content(body)

    with smtplib.SMTP(settings["host"], settings["port"], timeout=30) as server:
        if settings["use_tls"]:
            server.starttls()
        if settings.get("user") and settings.get("password"):
            server.login(settings["user"], settings["password"])
        server.send_message(message)


def handle_alerts(payload, config_path, dry_run=False):
    config = load_alert_config(config_path)
    alerts = triggered_alerts(payload, config)
    pending_alerts, state = filter_unsent_alerts(alerts, ALERT_STATE_PATH, dedupe=config.get("dedupe", True))

    if not alerts:
        print("No alert rule matched the latest ACRI/NCRI scores.")
        return
    if not pending_alerts:
        print("Alert rule matched, but all matched alerts were already sent for this data date.")
        return

    subject, body = build_alert_email(pending_alerts, config)
    if dry_run:
        print("Alert dry run:")
        print(subject)
        print(body)
        return

    send_email(subject, body, email_settings(config))
    mark_alerts_sent(pending_alerts, ALERT_STATE_PATH, state)
    print(f"Sent {len(pending_alerts)} alert email item(s).")


def parse_args():
    parser = argparse.ArgumentParser(description="Fetch market data and optionally send ACRI/NCRI email alerts.")
    parser.add_argument("--send-email", action="store_true", help="Send email when the latest score enters a configured alert range.")
    parser.add_argument("--dry-run-alerts", action="store_true", help="Print matched alerts without sending email or writing alert state.")
    parser.add_argument("--alert-config", default=str(ALERT_CONFIG_PATH), help="Path to alert config JSON.")
    return parser.parse_args()


def main():
    args = parse_args()
    payload = {
        "meta": {
            "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
            "source": "real-free-snapshot",
            "notes": [
                "A股全A口径使用中证全指 000985.CSI 替代万得全A。",
                "指数价格已标准化到 0-100；ACRI/NCRI 为真实指标计算后的 0-100 积分。",
            ],
        },
        "cn": build_cn_dataset(),
        "us": build_us_dataset(),
    }

    payload["meta"]["cn_latest_date"] = payload["cn"]["dates"][-1]
    payload["meta"]["us_latest_date"] = payload["us"]["dates"][-1]
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {OUT_PATH}")
    print(f"CN latest: {payload['meta']['cn_latest_date']}")
    print(f"US latest: {payload['meta']['us_latest_date']}")

    if args.send_email or args.dry_run_alerts:
        handle_alerts(payload, Path(args.alert_config), dry_run=args.dry_run_alerts)


if __name__ == "__main__":
    main()
