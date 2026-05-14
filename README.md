# 股债周期温度计

这是一个前端 MVP，用于展示两个 0-100 周期积分：

- `ACRI`：A股周期风险积分。低分对应 A股低温区，高分对应 A股高温区。
- `NCRI`：美股/纳指周期风险积分。低分对应美股低温区，高分对应美股高温区。

当前版本已经接入本地真实数据快照：`scripts/fetch_market_data.py` 会调用免费公开接口生成 `data/market-data.json`，页面启动时优先读取这个 JSON；如果文件不存在或读取失败，才回退到 `app.js` 内的演示数据生成器。

图表支持 `三年`、`一年`、`三个月`、`一个月`、`周`、`天` 六个显示范围，底层数据仍保留每日粒度。

## 数据结构

```js
{
  cn: {
    dates: [Date],
    series: [
      { id: "acri", label: "ACRI 积分", values: [Number], primary: true },
      { id: "windAllA", label: "中证全指(全A替代)", values: [Number] },
      { id: "csi300", label: "沪深300", values: [Number] },
      { id: "chinext", label: "创业板指", values: [Number] },
      { id: "star50", label: "科创50", values: [Number] }
    ]
  },
  us: {
    dates: [Date],
    series: [
      { id: "ncri", label: "NCRI 积分", values: [Number], primary: true },
      { id: "nasdaq", label: "纳斯达克", values: [Number] },
      { id: "sp500", label: "标普500", values: [Number] },
      { id: "bitcoin", label: "比特币", values: [Number] }
    ]
  }
}
```

指数曲线目前统一标准化到 `0-100`，这样可以和 ACRI/NCRI 放在同一个图里观察顶部和底部对应关系。

## 更新数据

```bash
python3 scripts/fetch_market_data.py
```

生成成功后刷新本地页面即可。完整免费源清单见 [DATA_SOURCES.md](DATA_SOURCES.md)。

- A股：中证全指替代万得全A；沪深300、科创50走中证指数公司，创业板优先东方财富，失败时用腾讯 K 线。
- 美股：纳斯达克100走 Nasdaq historical，标普500用 SPY ETF 代理，信用和利率压力用 HYG/IEF/SHY ETF 代理，VIX 走 Cboe。
- 比特币：优先 Binance/CoinGecko；当前环境 Binance 地区限制、CoinGecko 长历史限制，因此自动回退到 BITO ETF 代理。
- 提醒：按 `ACRI <= 20`、`ACRI >= 80`、`NCRI <= 20`、`NCRI >= 80` 先做基础阈值，再加入趋势确认。

## 邮件提醒

复制 `alerts.config.example.json` 为 `alerts.config.json`，把 `recipients`、SMTP host、SMTP user/from 改成自己的邮箱配置。邮箱授权码不要写进前端，建议放到环境变量：

```bash
export SMTP_PASSWORD="你的邮箱授权码"
python3 scripts/fetch_market_data.py --send-email
```

先不发邮件、只看会触发什么内容：

```bash
python3 scripts/fetch_market_data.py --dry-run-alerts
```

默认规则是：`0-20` 发送“处于买入区间”，`80-100` 发送“处于卖出区间”。脚本会在 `data/alert-state.json` 里记录已发送的 `日期 + 指标 + 规则`，避免同一天重复轰炸邮箱。
