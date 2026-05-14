# 免费数据源清单

目标：每天收盘后调用一次，更新 ACRI / NCRI 和图表曲线。

## 结论

- 当前没有免费接口能稳定提供“万得全A”的官方完整口径。`万得全A` 是 Wind 专有指数，免费方案建议用 `中证全指 000985.CSI` 或 `国证A指 399317.SZ` 替代。
- 当前脚本不依赖 AKShare 包，直接调用中证指数公司、东方财富、腾讯、Nasdaq、Cboe 等免费 HTTP 接口。
- A股估值使用中证指数公司 `index-perf` 的中证全指 PE 字段，股债性价比使用中国10年国债收益率。
- 美股因为 FRED/Yahoo 在当前网络下超时或限流，已改为 Nasdaq historical + Cboe + ETF 代理组合。
- VIX 用 Cboe 官方 CSV。
- BTC 优先 Binance 公共 K 线，失败时 CoinGecko；若长历史不足则用 Nasdaq BITO ETF 做三年图表代理。

## A股价格曲线

| 目标 | 推荐源 | 接口 | 代码 |
|---|---|---|---|
| 万得全A替代 | 中证指数公司 | `https://www.csindex.com.cn/csindex-home/perf/index-perf?indexCode=000985` | 中证全指 |
| 万得全A替代2 | AKShare / 东方财富 | `ak.stock_zh_index_daily_em(symbol="sz399317")` | 国证A指 |
| 沪深300 | 中证指数公司 | `indexCode=000300` | 沪深300 |
| 创业板指 | 东方财富 / 腾讯备用 | `push2his.eastmoney.com` / `web.ifzq.gtimg.cn/appstock/app/fqkline/get` | 创业板指 |
| 科创50 | 中证指数公司 | `indexCode=000688` | 科创50 |

返回字段：`date, open, close, high, low, volume, amount`。

## A股估值与股债性价比

| 目标 | 推荐源 | 接口 | 用法 |
|---|---|---|---|
| 中证指数 PE | 中证指数公司 | `index-perf?indexCode=000300` | 取 `peg` |
| 中证全指 PE | 中证指数公司 | `index-perf?indexCode=000985` | 替代万得全A估值 |
| 科创50 PE | 中证指数公司 | `index-perf?indexCode=000688` | 若接口无数据则仅展示价格曲线 |
| 创业板 PE / PB | Tushare | `pro.index_dailybasic(ts_code="399006.SZ")` | 需要 token；可补历史 |
| 沪深300 PE / PB | Tushare | `pro.index_dailybasic(ts_code="000300.SH")` | 需要 token；可补历史 |
| 中国10年国债 | 东方财富 | `datacenter.eastmoney.com/api/data/get?type=RPTA_WEB_TREASURYYIELD` | 取 `EMM00166466` |
| 中国10年国债备选 | AKShare / 新浪 | `ak.bond_gb_zh_sina(symbol="中国10年期国债")` | 最近约1000个交易日 |

ACRI 核心公式：

```text
股债性价比 = 1 / PE_TTM - 中国10年期国债收益率
ACRI = 100 - percentile(股债性价比)
```

## 美股与 BTC 价格曲线

| 目标 | 推荐源 | 接口 |
|---|---|---|
| 纳斯达克100 | Nasdaq | `https://api.nasdaq.com/api/quote/NDX/historical?assetclass=index` |
| 标普500 | Nasdaq | `https://api.nasdaq.com/api/quote/SPY/historical?assetclass=etf` |
| BTC/USD | Binance | `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000` |
| BTC/USD 备选 | CoinGecko | `https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=usd&days=365` |
| BTC 三年代理 | Nasdaq | `https://api.nasdaq.com/api/quote/BITO/historical?assetclass=etf` |

## 美股 NCRI 指标

| 指标 | 推荐源 | 接口 |
|---|---|---|
| 长端利率压力代理 | Nasdaq | `IEF` ETF historical，价格越低代表利率压力越高 |
| 中短端相对利率代理 | Nasdaq | `IEF / SHY` 比值 |
| 高收益债压力代理 | Nasdaq | `HYG` ETF 63日涨跌，走弱代表信用压力上升 |
| VIX | Cboe | `https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv` |
| VVIX 备选 | Cboe | `https://cdn.cboe.com/api/global/us_indices/daily_prices/VVIX_History.csv` |
| S&P 500 CAPE | Shiller / Yale | `https://www.econ.yale.edu/~shiller/data/ie_data.xls` |

NCRI 免费版建议不用 Forward PE，因为稳定、免费、长历史的 Forward PE 很难拿。当前脚本用 `价格分位 + 200日趋势 + 债券ETF利率压力 + HYG信用压力 + VIX + 回撤修正`。

## 每日调用计划

每天北京时间 21:30 后：

- A股：更新指数价格、A股估值、中国10年国债。
- 若 A股估值接口当天未更新，沿用最近一个交易日。

每天北京时间 07:30 后：

- 美股：更新 Nasdaq 指数/ETF、Cboe VIX、Binance/CoinGecko/BITO BTC。
- 若某个免费源当天为空，沿用最近一个美股交易日；若 BTC 现货长历史受限，使用 BITO ETF 保证三年图表连续。

## 需要注意

- 免费源会改字段或限流，采集器要做缓存、重试、字段校验。
- Wind 全A若必须完全一致，需要 Wind 付费源；免费替代只能做到趋势相似。
- AKShare 是封装库，不是数据版权方；生产使用前要接受数据源变动风险。
