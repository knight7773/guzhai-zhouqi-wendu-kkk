const COLORS = {
  acri: "#14202b",
  ncri: "#14202b",
  windAllA: "#2563eb",
  csi300: "#138a66",
  chinext: "#a96707",
  star50: "#7058c8",
  nasdaq: "#2563eb",
  sp500: "#138a66",
  bitcoin: "#c04f81",
};

const ZONES = [
  { min: 0, max: 20, label: "低温入场", axisLabel: "0-20 低温", action: "密切观察", tone: "low", color: "rgba(19, 138, 102, 0.12)", accent: "#138a66" },
  { min: 20, max: 40, label: "偏低分批", axisLabel: "20-40 偏低", action: "分批配置", tone: "mild", color: "rgba(15, 138, 152, 0.11)", accent: "#0f8a98" },
  { min: 40, max: 60, label: "中性持有", axisLabel: "40-60 中性", action: "维持跟踪", tone: "neutral", color: "rgba(101, 115, 131, 0.12)", accent: "#657383" },
  { min: 60, max: 80, label: "偏高控仓", axisLabel: "60-80 偏高", action: "控制新增", tone: "warm", color: "rgba(169, 103, 7, 0.14)", accent: "#a96707" },
  { min: 80, max: 100, label: "高温减仓", axisLabel: "80-100 高温", action: "减仓观察", tone: "hot", color: "rgba(217, 75, 61, 0.13)", accent: "#d94b3d" },
];

const RANGE_OPTIONS = [
  { id: "3y", label: "三年", days: 365 * 3 },
  { id: "1y", label: "一年", days: 365 },
  { id: "3m", label: "三个月", days: 92 },
  { id: "1m", label: "一个月", days: 31 },
  { id: "1w", label: "周", days: 7 },
  { id: "1d", label: "天", days: 1 },
];

const state = {
  cn: {
    chart: null,
    range: "3y",
    visible: new Set(["acri", "windAllA", "csi300", "chinext", "star50"]),
  },
  us: {
    chart: null,
    range: "3y",
    visible: new Set(["ncri", "nasdaq", "sp500", "bitcoin"]),
  },
};

function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, value));
}

function softScale(value, min = 3, max = 97) {
  const compressed = 1 / (1 + Math.exp(-(value - 50) / 18));
  return min + compressed * (max - min);
}

function smoothNoise(i, speedA, speedB, ampA, ampB) {
  return Math.sin(i * speedA) * ampA + Math.cos(i * speedB) * ampB;
}

function dailyWave(i, phase, amp = 1) {
  return smoothNoise(i + phase, 0.038, 0.087, amp * 1.2, amp * 0.7);
}

function formatMonth(date) {
  return date.toLocaleDateString("zh-CN", { year: "numeric", month: "short" });
}

function formatFullDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatAxisDate(date, rangeId) {
  if (["1d", "1w", "1m", "3m"].includes(rangeId)) {
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}`;
}

function makeDates() {
  const start = new Date(2015, 0, 1);
  const end = new Date(2026, 4, 14);
  const points = Math.floor((end - start) / 86400000) + 1;
  return Array.from({ length: points }, (_, i) => {
    const date = new Date(start);
    date.setDate(start.getDate() + i);
    return date;
  });
}

function dayIndex(dateText) {
  const start = new Date(2015, 0, 1);
  const target = new Date(`${dateText}T00:00:00`);
  return Math.round((target - start) / 86400000);
}

function bump(i, centerDate, widthDays, amp) {
  const x = (i - dayIndex(centerDate)) / widthDays;
  return amp * Math.exp(-0.5 * x * x);
}

function makeCycleData() {
  const dates = makeDates();
  const points = dates.length;
  const cnScore = [];
  const usScore = [];
  const windAllA = [];
  const csi300 = [];
  const chinext = [];
  const star50 = [];
  const nasdaq = [];
  const sp500 = [];
  const bitcoin = [];

  for (let i = 0; i < points; i += 1) {
    const cnTop2015 = bump(i, "2015-06-15", 126, 58);
    const cnBottom2018 = bump(i, "2018-12-31", 196, -42);
    const cnTop2021 = bump(i, "2021-02-18", 238, 38);
    const cnBottom2024 = bump(i, "2024-02-05", 168, -45);
    const cnBase = 48 + smoothNoise(i, 0.0038, 0.0101, 17, 8);
    const cn = clamp(softScale(cnBase + cnTop2015 + cnBottom2018 + cnTop2021 + cnBottom2024) + dailyWave(i, 12, 1.1), 2, 98);
    cnScore.push(cn);

    const usTop2021 = bump(i, "2021-11-19", 210, 48);
    const usBottom2022 = bump(i, "2022-10-14", 168, -48);
    const usCovid = bump(i, "2020-03-23", 84, -38);
    const usTop2026 = bump(i, "2026-04-20", 210, 30);
    const usBase = 45 + smoothNoise(i, 0.0033, 0.0074, 16, 9);
    const us = clamp(softScale(usBase + usTop2021 + usBottom2022 + usCovid + usTop2026) + dailyWave(i, 64, 1.2), 2, 98);
    usScore.push(us);

    windAllA.push(clamp(softScale(cn + smoothNoise(i, 0.0048, 0.02, 5, 3)) + dailyWave(i, 92, 1.4), 2, 98));
    csi300.push(clamp(softScale(cn + smoothNoise(i + 126, 0.0046, 0.017, 6, 4)) + dailyWave(i, 156, 1.1), 2, 98));
    chinext.push(clamp(softScale(cn + cnTop2021 * 0.32 + smoothNoise(i + 294, 0.0066, 0.023, 8, 5)) + dailyWave(i, 242, 1.8), 2, 98));
    star50.push(clamp(softScale(cn + bump(i, "2020-10-01", 322, 22) + smoothNoise(i + 616, 0.0059, 0.026, 7, 4)) + dailyWave(i, 318, 1.7), 2, 98));

    nasdaq.push(clamp(softScale(us + usTop2021 * 0.28 + smoothNoise(i, 0.0051, 0.015, 7, 4)) + dailyWave(i, 404, 1.5), 2, 98));
    sp500.push(clamp(softScale(us + smoothNoise(i + 140, 0.004, 0.013, 5, 3)) + dailyWave(i, 481, 1.0), 2, 98));
    bitcoin.push(clamp(softScale(us + usTop2021 * 0.6 + bump(i, "2025-10-10", 182, 28) + smoothNoise(i + 357, 0.0091, 0.029, 11, 7)) + dailyWave(i, 533, 2.6), 2, 98));
  }

  return {
    cn: {
      dates,
      series: [
        { id: "acri", label: "ACRI 积分", values: cnScore, color: COLORS.acri, width: 3.2, primary: true, unit: "分" },
        { id: "windAllA", label: "中证全指(演示)", values: windAllA, color: COLORS.windAllA, width: 2, unit: "标准化" },
        { id: "csi300", label: "沪深300", values: csi300, color: COLORS.csi300, width: 2, unit: "标准化" },
        { id: "chinext", label: "创业板指", values: chinext, color: COLORS.chinext, width: 2, unit: "标准化" },
        { id: "star50", label: "科创50", values: star50, color: COLORS.star50, width: 2, unit: "标准化" },
      ],
    },
    us: {
      dates,
      series: [
        { id: "ncri", label: "NCRI 积分", values: usScore, color: COLORS.ncri, width: 3.2, primary: true, unit: "分" },
        { id: "nasdaq", label: "纳斯达克", values: nasdaq, color: COLORS.nasdaq, width: 2, unit: "标准化" },
        { id: "sp500", label: "标普500", values: sp500, color: COLORS.sp500, width: 2, unit: "标准化" },
        { id: "bitcoin", label: "比特币", values: bitcoin, color: COLORS.bitcoin, width: 2, unit: "标准化" },
      ],
    },
  };
}

function hydrateSeries(series) {
  return {
    ...series,
    color: series.color || COLORS[series.id] || "#334155",
    width: series.width || (series.primary ? 3.2 : 2),
    values: series.values.map((value) => (Number.isFinite(value) ? value : null)),
  };
}

function hydrateDataset(payload) {
  return {
    ...payload,
    cn: {
      ...payload.cn,
      dates: payload.cn.dates.map((item) => new Date(`${item}T00:00:00`)),
      series: payload.cn.series.map(hydrateSeries),
    },
    us: {
      ...payload.us,
      dates: payload.us.dates.map((item) => new Date(`${item}T00:00:00`)),
      series: payload.us.series.map(hydrateSeries),
    },
  };
}

async function loadCycleData() {
  try {
    const response = await fetch(`data/market-data.json?t=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return { dataset: hydrateDataset(await response.json()), isReal: true };
  } catch (error) {
    console.warn("Falling back to local demo data:", error);
    return { dataset: makeCycleData(), isReal: false };
  }
}

function rangeLabel(rangeId) {
  return RANGE_OPTIONS.find((range) => range.id === rangeId)?.label ?? rangeId;
}

function getRangeData(data, rangeId) {
  const option = RANGE_OPTIONS.find((range) => range.id === rangeId) ?? RANGE_OPTIONS[0];
  const endDate = data.dates.at(-1);
  const startDate = new Date(endDate);
  startDate.setDate(endDate.getDate() - option.days);
  let startIndex = data.dates.findIndex((date) => date >= startDate);

  if (startIndex < 0) {
    startIndex = 0;
  }

  const dateSlice = data.dates.slice(startIndex);
  return {
    dates: dateSlice,
    series: data.series.map((series) => ({
      ...series,
      values: series.values.slice(startIndex),
    })),
  };
}

class CycleChart {
  constructor({ canvas, tooltip, data, visibleIds, rangeId }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.tooltip = tooltip;
    this.fullData = data;
    this.data = getRangeData(data, rangeId);
    this.visibleIds = visibleIds;
    this.rangeId = rangeId;
    this.hoverIndex = null;
    this.bounds = { left: 112, top: 26, right: 24, bottom: 60 };
    this.resizeObserver = new ResizeObserver(() => this.draw());
    this.resizeObserver.observe(canvas.parentElement);
    this.bind();
    this.draw();
  }

  bind() {
    this.canvas.addEventListener("pointermove", (event) => this.onPointerMove(event));
    this.canvas.addEventListener("pointerleave", () => {
      this.hoverIndex = null;
      this.tooltip.style.display = "none";
      this.draw();
    });
  }

  setVisible(visibleIds) {
    this.visibleIds = visibleIds;
    this.draw();
  }

  setRange(rangeId) {
    this.rangeId = rangeId;
    this.data = getRangeData(this.fullData, rangeId);
    this.hoverIndex = null;
    this.tooltip.style.display = "none";
    this.draw();
  }

  syncSize() {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(rect.width * ratio);
    const height = Math.round(rect.height * ratio);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { width: rect.width, height: rect.height };
  }

  xAt(index, area) {
    const maxIndex = Math.max(this.data.dates.length - 1, 1);
    return area.x + (index / maxIndex) * area.width;
  }

  yAt(value, area, domain = this.domain) {
    const span = Math.max(domain.max - domain.min, 1);
    return area.y + area.height - ((value - domain.min) / span) * area.height;
  }

  getPlotArea(size) {
    return {
      x: this.bounds.left,
      y: this.bounds.top,
      width: size.width - this.bounds.left - this.bounds.right,
      height: size.height - this.bounds.top - this.bounds.bottom,
    };
  }

  getDomain() {
    if (this.rangeId === "3y") {
      return { min: 0, max: 100 };
    }

    const values = this.data.series
      .filter((series) => this.visibleIds.has(series.id))
      .flatMap((series) => series.values)
      .filter((value) => Number.isFinite(value));

    if (values.length === 0) {
      return { min: 0, max: 100 };
    }

    const minValue = Math.min(...values);
    const maxValue = Math.max(...values);
    const span = Math.max(maxValue - minValue, 2);
    const padding = Math.max(4, span * 0.42);
    const min = Math.max(0, Math.floor((minValue - padding) / 5) * 5);
    const max = Math.min(100, Math.ceil((maxValue + padding) / 5) * 5);

    if (max - min < 10) {
      const center = (max + min) / 2;
      return {
        min: Math.max(0, Math.floor((center - 5) / 5) * 5),
        max: Math.min(100, Math.ceil((center + 5) / 5) * 5),
      };
    }

    return { min, max };
  }

  getTicks(domain) {
    if (domain.min === 0 && domain.max === 100) {
      return [0, 20, 40, 60, 80, 100];
    }

    const ticks = [];
    const step = Math.max(5, Math.ceil((domain.max - domain.min) / 4 / 5) * 5);
    const first = Math.ceil(domain.min / step) * step;

    for (let value = first; value <= domain.max; value += step) {
      ticks.push(value);
    }

    if (!ticks.includes(domain.min)) {
      ticks.unshift(domain.min);
    }
    if (!ticks.includes(domain.max)) {
      ticks.push(domain.max);
    }

    return ticks;
  }

  draw() {
    const size = this.syncSize();
    const ctx = this.ctx;
    const area = this.getPlotArea(size);
    this.domain = this.getDomain();
    ctx.clearRect(0, 0, size.width, size.height);
    this.drawZones(ctx, area);
    this.drawGrid(ctx, area);
    this.drawZoneLabels(ctx, area);
    this.drawSeries(ctx, area);
    this.drawAxes(ctx, area, size);
    if (this.hoverIndex !== null) {
      this.drawHover(ctx, area);
    }
  }

  drawZones(ctx, area) {
    ZONES.forEach((zone) => {
      const visibleMin = Math.max(zone.min, this.domain.min);
      const visibleMax = Math.min(zone.max, this.domain.max);

      if (visibleMax <= visibleMin) {
        return;
      }

      const yTop = this.yAt(visibleMax, area);
      const yBottom = this.yAt(visibleMin, area);
      ctx.fillStyle = zone.color;
      ctx.fillRect(area.x, yTop, area.width, yBottom - yTop);
    });
  }

  drawGrid(ctx, area) {
    ctx.save();
    ctx.strokeStyle = "rgba(99, 113, 125, 0.2)";
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 7]);
    this.getTicks(this.domain).forEach((value) => {
      const y = this.yAt(value, area);
      ctx.beginPath();
      ctx.moveTo(area.x, y);
      ctx.lineTo(area.x + area.width, y);
      ctx.stroke();
    });
    ctx.restore();
  }

  drawZoneLabels(ctx, area) {
    ctx.save();
    ctx.font = "11px Inter, system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ZONES.forEach((zone) => {
      const visibleMin = Math.max(zone.min, this.domain.min);
      const visibleMax = Math.min(zone.max, this.domain.max);
      if (visibleMax <= visibleMin) {
        return;
      }

      const y = (this.yAt(visibleMax, area) + this.yAt(visibleMin, area)) / 2;
      const text = zone.axisLabel;
      const x = 16;
      const width = ctx.measureText(text).width + 16;
      const height = 22;
      ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
      ctx.strokeStyle = "rgba(99, 113, 125, 0.16)";
      ctx.lineWidth = 1;
      this.roundRect(ctx, x - 8, y - height / 2, width, height, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = zone.accent;
      ctx.fillText(text, x, y + 0.5);
    });
    ctx.restore();
  }

  roundRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }

  drawAxes(ctx, area, size) {
    ctx.save();
    ctx.fillStyle = "#63717d";
    ctx.font = "12px Inter, system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    this.getTicks(this.domain).forEach((value) => {
      ctx.fillText(String(value), area.x - 10, this.yAt(value, area));
    });

    const tickCount = Math.min(this.data.dates.length, size.width < 520 ? 3 : size.width < 820 ? 4 : 5);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let i = 0; i < tickCount; i += 1) {
      const index = tickCount === 1 ? 0 : Math.round((i / (tickCount - 1)) * (this.data.dates.length - 1));
      ctx.fillText(formatAxisDate(this.data.dates[index], this.rangeId), this.xAt(index, area), area.y + area.height + 18);
    }
    ctx.restore();
  }

  drawSeries(ctx, area) {
    const visibleSeries = this.data.series.filter((series) => this.visibleIds.has(series.id));
    visibleSeries.forEach((series) => {
      const points = series.values.map((value, index) => ({
        x: this.xAt(index, area),
        y: Number.isFinite(value) ? this.yAt(value, area) : null,
      }));
      ctx.save();
      ctx.strokeStyle = series.color;
      ctx.lineWidth = series.width;
      ctx.globalAlpha = series.primary ? 1 : 0.82;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      this.drawSoftLine(ctx, points);
      ctx.restore();
    });
  }

  drawSoftLine(ctx, points) {
    const runs = [];
    let currentRun = [];
    points.forEach((point) => {
      if (Number.isFinite(point.y)) {
        currentRun.push(point);
      } else if (currentRun.length > 0) {
        runs.push(currentRun);
        currentRun = [];
      }
    });
    if (currentRun.length > 0) {
      runs.push(currentRun);
    }

    if (runs.length === 0) {
      return;
    }

    runs.forEach((run) => this.drawSoftLineRun(ctx, run));
  }

  drawSoftLineRun(ctx, points) {
    if (points.length === 1) {
      ctx.beginPath();
      ctx.arc(points[0].x, points[0].y, 4, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);

    if (points.length === 2) {
      const midX = (points[0].x + points[1].x) / 2;
      const midY = (points[0].y + points[1].y) / 2;
      ctx.quadraticCurveTo(midX, midY, points[1].x, points[1].y);
      ctx.stroke();
      return;
    }

    for (let i = 1; i < points.length - 1; i += 1) {
      const midX = (points[i].x + points[i + 1].x) / 2;
      const midY = (points[i].y + points[i + 1].y) / 2;
      ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
    }

    const last = points[points.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }

  drawHover(ctx, area) {
    const x = this.xAt(this.hoverIndex, area);
    ctx.save();
    ctx.strokeStyle = "rgba(24, 32, 38, 0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, area.y);
    ctx.lineTo(x, area.y + area.height);
    ctx.stroke();

    this.data.series
      .filter((series) => this.visibleIds.has(series.id))
      .forEach((series) => {
        const value = series.values[this.hoverIndex];
        if (!Number.isFinite(value)) {
          return;
        }
        const y = this.yAt(value, area);
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = series.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, series.primary ? 5 : 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });
    ctx.restore();
  }

  onPointerMove(event) {
    const rect = this.canvas.getBoundingClientRect();
    const size = { width: rect.width, height: rect.height };
    const area = this.getPlotArea(size);
    const x = event.clientX - rect.left;
    const ratio = clamp((x - area.x) / area.width, 0, 1);
    this.hoverIndex = Math.round(ratio * (this.data.dates.length - 1));
    this.updateTooltip(event, rect);
    this.draw();
  }

  updateTooltip(event, rect) {
    const lines = this.data.series
      .filter((series) => this.visibleIds.has(series.id))
      .map((series) => {
        const value = series.values[this.hoverIndex];
        const displayValue = Number.isFinite(value) ? `${Math.round(value)}${series.primary ? "分" : ""}` : "—";
        return `
          <div class="tooltip-line">
            <span style="display:flex;align-items:center;gap:8px"><i style="background:${series.color}"></i>${series.label}</span>
            <strong>${displayValue}</strong>
          </div>
        `;
      })
      .join("");

    this.tooltip.innerHTML = `<span class="tooltip-date">${formatFullDate(this.data.dates[this.hoverIndex])} · ${rangeLabel(this.rangeId)}</span>${lines}`;
    this.tooltip.style.display = "block";

    const frameRect = this.canvas.parentElement.getBoundingClientRect();
    const width = this.tooltip.offsetWidth;
    const x = event.clientX - frameRect.left;
    const y = event.clientY - frameRect.top;
    const left = x + width + 18 > rect.width ? x - width - 14 : x + 14;
    const top = y + 20 > rect.height - 120 ? y - 118 : y + 16;
    this.tooltip.style.left = `${Math.max(10, left)}px`;
    this.tooltip.style.top = `${Math.max(10, top)}px`;
  }
}

function getZone(score) {
  return ZONES.find((zone) => score >= zone.min && (score < zone.max || zone.max === 100)) || ZONES[2];
}

function setText(selector, value) {
  const element = document.querySelector(selector);
  if (element) {
    element.textContent = value;
  }
}

function setZoneBadge(selector, zone) {
  const element = document.querySelector(selector);
  if (!element) {
    return;
  }
  element.textContent = zone.label;
  element.className = `zone-badge zone-${zone.tone}`;
}

function setMeter(selector, score, zone) {
  const element = document.querySelector(selector);
  if (!element) {
    return;
  }
  element.style.width = `${Math.round(clamp(score))}%`;
  element.style.background = zone.accent;
}

function latestFinite(values) {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (Number.isFinite(values[index])) {
      return values[index];
    }
  }
  return 50;
}

function formatDelta(series, days = 30) {
  const current = latestFinite(series.values);
  const finiteValues = series.values.filter((value) => Number.isFinite(value));
  const previous = finiteValues.at(-(days + 1)) ?? finiteValues[0] ?? current;
  const delta = Math.round(current - previous);

  if (delta === 0) {
    return `近${days}天持平`;
  }

  return `近${days}天${delta > 0 ? "升温" : "降温"} ${Math.abs(delta)} 分`;
}

function buildSignalBrief(cnScore, cnZone, usScore, usZone) {
  const entryMarkets = [];
  const exitMarkets = [];

  if (cnScore <= 25) entryMarkets.push("A股");
  if (usScore <= 25) entryMarkets.push("美股");
  if (cnScore >= 75) exitMarkets.push("A股");
  if (usScore >= 75) exitMarkets.push("美股");

  if (entryMarkets.length > 0) {
    return `${entryMarkets.join("、")}进入低温观察区，适合把估值、趋势确认和分批计划放到主视图；A股当前为${cnZone.label}，美股当前为${usZone.label}。`;
  }

  if (exitMarkets.length > 0) {
    return `${exitMarkets.join("、")}进入高温观察区，新增仓位需要更严格的风险预算；A股当前为${cnZone.label}，美股当前为${usZone.label}。`;
  }

  return `A股当前为${cnZone.label}，美股当前为${usZone.label}。两个市场都未触发极端阈值，更适合保持跟踪、等待温度离开中性区。`;
}

function buildControls(container, marketKey, data) {
  container.innerHTML = "";
  data.series.forEach((series) => {
    const label = document.createElement("label");
    label.className = "series-toggle";
    label.innerHTML = `
      <input type="checkbox" value="${series.id}" aria-label="显示${series.label}" ${state[marketKey].visible.has(series.id) ? "checked" : ""} />
      <span class="swatch" style="background:${series.color}"></span>
      <span class="series-name">${series.label}</span>
      <span class="series-meta">${series.primary ? "积分" : "指数"}</span>
    `;
    const input = label.querySelector("input");
    input.addEventListener("change", () => {
      if (input.checked) {
        state[marketKey].visible.add(series.id);
      } else {
        state[marketKey].visible.delete(series.id);
      }
      state[marketKey].chart.setVisible(state[marketKey].visible);
    });
    container.appendChild(label);
  });
}

function buildRangeControls(container, marketKey) {
  container.innerHTML = "";
  RANGE_OPTIONS.forEach((option) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `range-button${state[marketKey].range === option.id ? " is-active" : ""}`;
    button.textContent = option.label;
    button.setAttribute("aria-pressed", state[marketKey].range === option.id ? "true" : "false");
    button.addEventListener("click", () => {
      state[marketKey].range = option.id;
      container.querySelectorAll(".range-button").forEach((item) => {
        const isActive = item === button;
        item.classList.toggle("is-active", isActive);
        item.setAttribute("aria-pressed", isActive ? "true" : "false");
      });
      state[marketKey].chart.setRange(option.id);
    });
    container.appendChild(button);
  });
}

function updateSummary(dataset) {
  const cnPrimary = dataset.cn.series.find((series) => series.id === "acri");
  const usPrimary = dataset.us.series.find((series) => series.id === "ncri");
  const cnScore = latestFinite(cnPrimary.values);
  const usScore = latestFinite(usPrimary.values);
  const cnZone = getZone(cnScore);
  const usZone = getZone(usScore);
  const cnLatestDate = dataset.cn.dates.at(-1);
  const usLatestDate = dataset.us.dates.at(-1);

  setText("#cn-current-score", Math.round(cnScore));
  setText("#us-current-score", Math.round(usScore));
  setText("#cn-current-change", formatDelta(cnPrimary));
  setText("#us-current-change", formatDelta(usPrimary));
  setText("#cn-current-action", cnZone.action);
  setText("#us-current-action", usZone.action);
  setText("#cn-score-pill", Math.round(cnScore));
  setText("#us-score-pill", Math.round(usScore));
  setText("#cn-latest-date", formatFullDate(cnLatestDate));
  setText("#us-latest-date", formatFullDate(usLatestDate));
  setText("#cn-panel-zone", cnZone.label);
  setText("#us-panel-zone", usZone.label);
  setText("#cn-panel-action", cnZone.action);
  setText("#us-panel-action", usZone.action);
  setText("#latest-range", `${formatFullDate(dataset.cn.dates[0])} - ${formatFullDate(cnLatestDate)}`);
  setText("#signal-brief", buildSignalBrief(cnScore, cnZone, usScore, usZone));
  setZoneBadge("#cn-current-zone", cnZone);
  setZoneBadge("#us-current-zone", usZone);
  setMeter("#cn-score-meter", cnScore, cnZone);
  setMeter("#us-score-meter", usScore, usZone);

  const allScores = [cnScore, usScore];
  setText("#entry-count", allScores.filter((score) => score <= 25).length);
  setText("#exit-count", allScores.filter((score) => score >= 75).length);
}

function updateSourcePanel(dataset, isReal) {
  if (!isReal) {
    setText("#data-status", "演示数据");
    setText("#source-brief", "未读取到 data/market-data.json，当前显示本地演示曲线。运行 python3 scripts/fetch_market_data.py 后刷新页面即可切换为真实快照。");
    return;
  }

  const generatedAt = dataset.meta?.generated_at ? new Date(dataset.meta.generated_at) : null;
  const generatedText = generatedAt && !Number.isNaN(generatedAt.getTime()) ? formatFullDate(generatedAt) : "未知时间";
  const btcSource = dataset.us?.raw?.btc_source || "Nasdaq BITO ETF proxy";
  setText("#data-status", "真实快照");
  setText(
    "#source-brief",
    `真实数据快照生成于 ${generatedText}。A股使用中证指数公司 000985/000300/000688、东方财富/腾讯创业板、中国10年国债收益率；美股使用 Nasdaq NDX 与 SPY/HYG/IEF/SHY、Cboe VIX；BTC 源：${btcSource}。`
  );
}

async function boot() {
  const { dataset, isReal } = await loadCycleData();

  buildControls(document.querySelector("#cn-series-controls"), "cn", dataset.cn);
  buildControls(document.querySelector("#us-series-controls"), "us", dataset.us);
  buildRangeControls(document.querySelector("#cn-range-controls"), "cn");
  buildRangeControls(document.querySelector("#us-range-controls"), "us");

  state.cn.chart = new CycleChart({
    canvas: document.querySelector("#cn-chart"),
    tooltip: document.querySelector("#cn-tooltip"),
    data: dataset.cn,
    visibleIds: state.cn.visible,
    rangeId: state.cn.range,
  });

  state.us.chart = new CycleChart({
    canvas: document.querySelector("#us-chart"),
    tooltip: document.querySelector("#us-tooltip"),
    data: dataset.us,
    visibleIds: state.us.visible,
    rangeId: state.us.range,
  });

  updateSummary(dataset);
  updateSourcePanel(dataset, isReal);
}

boot();
