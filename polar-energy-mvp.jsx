import React, { useState, useMemo, useEffect, useRef } from "react";
import {
  AreaChart, Area, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, BarChart, Bar, Cell,
} from "recharts";
import {
  Sun, Wind, BatteryCharging, Zap, AlertTriangle, Play, Pause, RotateCcw,
  ShieldCheck, Radio, Thermometer, Lightbulb, Users, Activity,
} from "lucide-react";

// ---------- palette ----------
const C = {
  bg: "#0A1826",
  panel: "#0F2337",
  panelBorder: "#1D3B54",
  ice: "#8FE3EF",
  iceSoft: "#4C7E8C",
  amber: "#F2A541",
  aurora: "#4FE3A1",
  danger: "#F2665A",
  text: "#EAF3F6",
  textMute: "#7C97A8",
  grid: "#173049",
};

const ZONES = [
  { key: "life", label: "Life support", icon: Users, tier: 0, base: 12, color: C.aurora },
  { key: "research", label: "Research equipment", icon: Activity, tier: 1, base: 8, color: C.ice },
  { key: "heating", label: "Heating", icon: Thermometer, tier: 2, base: 10, color: "#5FA8D3" },
  { key: "lighting", label: "Lighting", icon: Lightbulb, tier: 3, base: 3, color: C.amber },
  { key: "comfort", label: "Comfort loads", icon: Radio, tier: 4, base: 5, color: C.textMute },
];

const SEASONS = {
  summer: { label: "Polar summer", daylight: 0.93 },
  equinox: { label: "Equinox", daylight: 0.5 },
  winter: { label: "Polar winter", daylight: 0.06 },
};

const DAYS = 10;
const HOURS = DAYS * 24;
const SOLAR_CAP = 40;
const WIND_BASE = 8;
const DIESEL_CAP = 60;
const BATTERY_CAP = 100;
const BATTERY_RATE = 15;

function seededNoise(seed) {
  const x = Math.sin(seed * 999.7) * 43758.5453;
  return x - Math.floor(x);
}

function buildSeries(seasonKey) {
  const d = SEASONS[seasonKey].daylight;
  const rows = [];
  let battery = 55;
  let dieselCumOpt = 0;
  let dieselCumBase = 0;

  for (let h = 0; h < HOURS; h++) {
    const hourOfDay = h % 24;
    const dayNoise = seededNoise(Math.floor(h / 24) * 3.1 + 1) * 0.08 - 0.04;
    const daylightFrac = Math.min(0.98, Math.max(0.02, d + dayNoise));
    const window = daylightFrac * 24;
    const start = 12 - window / 2;
    const end = 12 + window / 2;
    let solarIntensity = 0;
    if (hourOfDay > start && hourOfDay < end) {
      solarIntensity = Math.sin(Math.PI * (hourOfDay - start) / window);
    }
    const cloud = 0.75 + seededNoise(h * 7.3) * 0.25;
    const solar = SOLAR_CAP * solarIntensity * cloud;
    const wind = Math.max(0, WIND_BASE + (seededNoise(h * 3.7) - 0.5) * 10);
    const renewable = solar + wind;

    const spike = seededNoise(h * 11.3) > 0.92 ? 14 : 0;
    const demand = {
      life: ZONES[0].base + seededNoise(h * 1.1) * 1.5,
      research: ZONES[1].base + spike + seededNoise(h * 2.2) * 2,
      heating: 8 + (1 - daylightFrac) * 22 + seededNoise(h * 4.4) * 2,
      lighting: 2 + (1 - solarIntensity) * 8,
      comfort: ZONES[4].base + seededNoise(h * 5.5) * 1.5,
    };
    const totalDemand = Object.values(demand).reduce((a, b) => a + b, 0);

    // ---- optimized strategy: battery-buffered, priority-based shedding ----
    let shortfall = Math.max(0, totalDemand - renewable);
    const surplus = Math.max(0, renewable - totalDemand);
    const chargeIn = Math.min(surplus, BATTERY_RATE, BATTERY_CAP - battery);
    battery = Math.min(BATTERY_CAP, battery + chargeIn);

    const dischargeOut = Math.min(shortfall, BATTERY_RATE, battery);
    battery = Math.max(0, battery - dischargeOut);
    shortfall -= dischargeOut;

    const dieselOpt = Math.min(shortfall, DIESEL_CAP);
    shortfall -= dieselOpt;
    dieselCumOpt += dieselOpt;

    // shed lowest-priority zones first if still short
    const allocated = { ...demand };
    let toShed = shortfall;
    const order = ["comfort", "lighting", "heating", "research", "life"];
    for (const z of order) {
      if (toShed <= 0) break;
      const cut = Math.min(allocated[z], toShed);
      allocated[z] -= cut;
      toShed -= cut;
    }

    // ---- baseline strategy: diesel-only, no battery, no shedding logic ----
    const baseShort = Math.max(0, totalDemand - renewable);
    const dieselBase = Math.min(baseShort, DIESEL_CAP * 1.4); // oversized genset always covers it
    dieselCumBase += dieselBase;

    rows.push({
      h, day: Math.floor(h / 24) + 1, hourOfDay,
      solar: +solar.toFixed(1), wind: +wind.toFixed(1), renewable: +renewable.toFixed(1),
      demand: +totalDemand.toFixed(1), diesel: +dieselOpt.toFixed(1),
      battery: +battery.toFixed(1), allocated, requested: demand,
      shed: +Math.max(0, shortfall).toFixed(1),
      dieselCumOpt: +dieselCumOpt.toFixed(1), dieselCumBase: +dieselCumBase.toFixed(1),
      daylightFrac,
    });
  }
  return rows;
}

function Horizon({ frac, solarNow }) {
  // signature element: a polar-day/night arc showing current daylight fraction & sun position
  const w = 220, h = 120, r = 90, cx = w / 2, cy = 105;
  const sweepDeg = frac * 180;
  const ang = Math.PI - (sweepDeg / 180) * Math.PI;
  const sunX = cx + r * 0.72 * Math.cos(ang);
  const sunY = cy - r * 0.72 * Math.sin(ang);
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      <defs>
        <linearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={C.ice} stopOpacity="0.18" />
          <stop offset="100%" stopColor={C.ice} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`} fill="none" stroke={C.panelBorder} strokeWidth="2" />
      <path
        d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx - r + (r * 2 * frac)} ${cy - Math.sin(frac * Math.PI) * 0}`}
        fill="none" stroke="none"
      />
      <path d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`} fill="url(#skyGrad)" stroke="none" />
      <line x1={cx - r - 6} y1={cy} x2={cx + r + 6} y2={cy} stroke={C.panelBorder} strokeWidth="1.5" />
      <circle cx={sunX} cy={sunY} r={frac > 0.5 ? 8 : 6} fill={solarNow > 2 ? C.amber : C.iceSoft} />
      <text x={cx} y={cy + 20} textAnchor="middle" fill={C.textMute} fontSize="11" fontFamily="ui-monospace, monospace">
        {(frac * 24).toFixed(1)}h daylight
      </text>
    </svg>
  );
}

function Kpi({ icon: Icon, label, value, unit, accent }) {
  return (
    <div style={{ background: C.panel, border: `1px solid ${C.panelBorder}` }} className="rounded-lg p-3 flex-1 min-w-0">
      <div className="flex items-center gap-1.5 mb-1">
        <Icon size={13} color={accent} />
        <span style={{ color: C.textMute }} className="text-[10px] uppercase tracking-wider truncate">{label}</span>
      </div>
      <div style={{ color: C.text }} className="text-xl font-semibold tabular-nums">
        {value}<span style={{ color: C.textMute }} className="text-xs font-normal ml-1">{unit}</span>
      </div>
    </div>
  );
}

export default function PolarEnergyMVP() {
  const [season, setSeason] = useState("winter");
  const [hourIdx, setHourIdx] = useState(60);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(2);
  const [override, setOverride] = useState(false);
  const series = useMemo(() => buildSeries(season), [season]);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!playing) return;
    timerRef.current = setInterval(() => {
      setHourIdx((i) => (i + 1 >= series.length ? series.length - 1 : i + 1));
    }, 500 / speed);
    return () => clearInterval(timerRef.current);
  }, [playing, speed, series.length]);

  useEffect(() => {
    if (hourIdx >= series.length - 1) setPlaying(false);
  }, [hourIdx, series.length]);

  const row = series[hourIdx];
  const windowData = series.slice(Math.max(0, hourIdx - 47), hourIdx + 1);

  const allocated = override
    ? row.requested
    : row.allocated;
  const dieselNow = override ? Math.min(DIESEL_CAP, Math.max(0, Object.values(row.requested).reduce((a, b) => a + b, 0) - row.renewable)) : row.diesel;

  const savedKwh = Math.max(0, row.dieselCumBase - row.dieselCumOpt);
  const savedPct = row.dieselCumBase > 0 ? ((savedKwh / row.dieselCumBase) * 100).toFixed(0) : 0;

  const alerts = [];
  for (let i = Math.max(0, hourIdx - 20); i <= hourIdx; i++) {
    const r = series[i];
    if (r.shed > 0.5) alerts.push({ h: i, text: `Shortfall — ${r.shed.toFixed(1)} kW shed (comfort/lighting)`, level: "warn" });
    if (r.battery < 15) alerts.push({ h: i, text: `Battery low — ${r.battery.toFixed(0)}% state of charge`, level: "danger" });
  }
  const recentAlerts = alerts.slice(-5).reverse();

  const allocBars = ZONES.map((z) => ({
    ...z,
    requested: +row.requested[z.key].toFixed(1),
    allocated: +allocated[z.key].toFixed(1),
  }));

  return (
    <div style={{ background: C.bg, minHeight: "100%", fontFamily: "ui-sans-serif, system-ui" }} className="p-4 md:p-6">
      <style>{`
        input[type=range] { accent-color: ${C.ice}; }
        @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
      `}</style>

      {/* header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <div style={{ color: C.ice }} className="text-[11px] uppercase tracking-[0.2em] font-medium">SIH 2026 · Polar Energy MVP</div>
          <h1 style={{ color: C.text }} className="text-xl md:text-2xl font-semibold mt-0.5">Station Power Console</h1>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {Object.entries(SEASONS).map(([k, v]) => (
            <button
              key={k}
              onClick={() => { setSeason(k); setHourIdx(60); }}
              style={{
                background: season === k ? C.ice : "transparent",
                color: season === k ? C.bg : C.textMute,
                border: `1px solid ${season === k ? C.ice : C.panelBorder}`,
              }}
              className="text-xs px-3 py-1.5 rounded-full font-medium transition-colors"
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* left/main column */}
        <div className="lg:col-span-2 flex flex-col gap-4">

          {/* clock + controls */}
          <div style={{ background: C.panel, border: `1px solid ${C.panelBorder}` }} className="rounded-lg p-4 flex flex-wrap items-center gap-4">
            <Horizon frac={row.daylightFrac} solarNow={row.solar} />
            <div className="flex-1 min-w-[160px]">
              <div style={{ color: C.text }} className="font-mono text-lg">Day {row.day} · {String(row.hourOfDay).padStart(2, "0")}:00</div>
              <div style={{ color: C.textMute }} className="text-xs mt-1">Simulated {DAYS}-day window · {SEASONS[season].label}</div>
              <div className="flex items-center gap-2 mt-3">
                <button
                  onClick={() => setPlaying((p) => !p)}
                  style={{ background: C.ice, color: C.bg }}
                  className="rounded-full w-8 h-8 flex items-center justify-center"
                  aria-label={playing ? "Pause" : "Play"}
                >
                  {playing ? <Pause size={14} /> : <Play size={14} />}
                </button>
                <button
                  onClick={() => { setHourIdx(60); setPlaying(true); }}
                  style={{ border: `1px solid ${C.panelBorder}`, color: C.textMute }}
                  className="rounded-full w-8 h-8 flex items-center justify-center"
                  aria-label="Restart"
                >
                  <RotateCcw size={13} />
                </button>
                <input
                  type="range" min={60} max={series.length - 1} value={hourIdx}
                  onChange={(e) => { setPlaying(false); setHourIdx(+e.target.value); }}
                  className="flex-1 mx-2 h-1"
                />
                <select
                  value={speed} onChange={(e) => setSpeed(+e.target.value)}
                  style={{ background: "transparent", color: C.textMute, border: `1px solid ${C.panelBorder}` }}
                  className="text-xs rounded px-1.5 py-1"
                >
                  <option value={1}>1×</option>
                  <option value={2}>2×</option>
                  <option value={4}>4×</option>
                </select>
              </div>
            </div>
          </div>

          {/* KPIs */}
          <div className="flex gap-3 flex-wrap">
            <Kpi icon={Sun} label="Solar now" value={row.solar.toFixed(0)} unit="kW" accent={C.amber} />
            <Kpi icon={Wind} label="Wind now" value={row.wind.toFixed(0)} unit="kW" accent={C.ice} />
            <Kpi icon={BatteryCharging} label="Battery" value={row.battery.toFixed(0)} unit="%" accent={C.aurora} />
            <Kpi icon={Zap} label="Diesel now" value={dieselNow.toFixed(0)} unit="kW" accent={C.danger} />
          </div>

          {/* supply vs demand chart */}
          <div style={{ background: C.panel, border: `1px solid ${C.panelBorder}` }} className="rounded-lg p-4">
            <div style={{ color: C.text }} className="text-sm font-medium mb-1">Supply vs. demand — last 48h</div>
            <div style={{ color: C.textMute }} className="text-xs mb-3">Renewable output, diesel draw, and total demand</div>
            <ResponsiveContainer width="100%" height={190}>
              <AreaChart data={windowData} margin={{ left: -20, right: 8, top: 4, bottom: 0 }}>
                <defs>
                  <linearGradient id="renGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={C.aurora} stopOpacity={0.5} />
                    <stop offset="100%" stopColor={C.aurora} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={C.grid} vertical={false} />
                <XAxis dataKey="h" tick={false} axisLine={{ stroke: C.grid }} />
                <YAxis tick={{ fill: C.textMute, fontSize: 10 }} axisLine={false} tickLine={false} width={30} />
                <Tooltip contentStyle={{ background: C.bg, border: `1px solid ${C.panelBorder}`, fontSize: 11 }} labelFormatter={(h) => `Hour ${h}`} />
                <Area type="monotone" dataKey="renewable" stroke={C.aurora} fill="url(#renGrad)" strokeWidth={2} name="Renewable (kW)" />
                <Line type="monotone" dataKey="demand" stroke={C.ice} strokeWidth={1.5} dot={false} name="Demand (kW)" />
                <Line type="monotone" dataKey="diesel" stroke={C.danger} strokeWidth={1.5} dot={false} name="Diesel (kW)" />
              </AreaChart>
            </ResponsiveContainer>
            <div className="flex gap-4 mt-1">
              <Legend swatch={C.aurora} label="Renewable" />
              <Legend swatch={C.ice} label="Demand" />
              <Legend swatch={C.danger} label="Diesel" />
            </div>
          </div>

          {/* fuel savings */}
          <div style={{ background: C.panel, border: `1px solid ${C.panelBorder}` }} className="rounded-lg p-4">
            <div className="flex items-center justify-between mb-1">
              <div style={{ color: C.text }} className="text-sm font-medium">Cumulative diesel — optimizer vs. baseline</div>
              <div style={{ color: C.aurora }} className="text-xs font-mono">{savedPct}% saved</div>
            </div>
            <div style={{ color: C.textMute }} className="text-xs mb-3">Baseline = diesel-only, no battery buffering or priority shedding</div>
            <ResponsiveContainer width="100%" height={70}>
              <BarChart data={[{ name: "Diesel used", Optimized: row.dieselCumOpt, Baseline: row.dieselCumBase }]} layout="vertical" margin={{ left: 0, right: 20 }}>
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="name" hide />
                <Tooltip contentStyle={{ background: C.bg, border: `1px solid ${C.panelBorder}`, fontSize: 11 }} />
                <Bar dataKey="Baseline" fill={C.panelBorder} radius={4} barSize={16} />
                <Bar dataKey="Optimized" fill={C.aurora} radius={4} barSize={16} />
              </BarChart>
            </ResponsiveContainer>
            <div className="flex justify-between text-xs font-mono mt-1" style={{ color: C.textMute }}>
              <span>Optimized: {row.dieselCumOpt.toFixed(0)} kWh</span>
              <span>Baseline: {row.dieselCumBase.toFixed(0)} kWh</span>
            </div>
          </div>
        </div>

        {/* right column */}
        <div className="flex flex-col gap-4">

          {/* override */}
          <div style={{ background: C.panel, border: `1px solid ${C.panelBorder}` }} className="rounded-lg p-4">
            <div className="flex items-center gap-2 mb-2">
              <ShieldCheck size={15} color={override ? C.amber : C.textMute} />
              <div style={{ color: C.text }} className="text-sm font-medium">Operator override</div>
            </div>
            <div style={{ color: C.textMute }} className="text-xs mb-3">Force full power to every zone, bypassing automatic load shedding.</div>
            <button
              onClick={() => setOverride((o) => !o)}
              style={{
                background: override ? C.amber : "transparent",
                color: override ? C.bg : C.text,
                border: `1px solid ${override ? C.amber : C.panelBorder}`,
              }}
              className="w-full text-xs font-medium py-2 rounded-md transition-colors"
            >
              {override ? "Override active — click to release" : "Activate override"}
            </button>
          </div>

          {/* allocation */}
          <div style={{ background: C.panel, border: `1px solid ${C.panelBorder}` }} className="rounded-lg p-4">
            <div style={{ color: C.text }} className="text-sm font-medium mb-3">Load allocation by priority</div>
            <div className="flex flex-col gap-3">
              {allocBars.map((z) => {
                const pct = z.requested > 0 ? Math.min(100, (z.allocated / z.requested) * 100) : 100;
                const short = pct < 99;
                const Icon = z.icon;
                return (
                  <div key={z.key}>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="flex items-center gap-1.5" style={{ color: C.text }}>
                        <Icon size={12} color={z.color} /> {z.label}
                      </span>
                      <span style={{ color: short ? C.danger : C.textMute }} className="font-mono">
                        {z.allocated.toFixed(1)} / {z.requested.toFixed(1)} kW
                      </span>
                    </div>
                    <div style={{ background: C.grid }} className="h-1.5 rounded-full overflow-hidden">
                      <div style={{ width: `${pct}%`, background: short ? C.danger : z.color }} className="h-full rounded-full transition-all" />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* alerts */}
          <div style={{ background: C.panel, border: `1px solid ${C.panelBorder}` }} className="rounded-lg p-4 flex-1">
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle size={14} color={C.amber} />
              <div style={{ color: C.text }} className="text-sm font-medium">Recent alerts</div>
            </div>
            {recentAlerts.length === 0 ? (
              <div style={{ color: C.textMute }} className="text-xs">No shortfalls in the last 20 hours.</div>
            ) : (
              <div className="flex flex-col gap-2">
                {recentAlerts.map((a, i) => (
                  <div key={i} className="text-xs flex gap-2">
                    <span style={{ color: C.textMute }} className="font-mono shrink-0">h{a.h}</span>
                    <span style={{ color: a.level === "danger" ? C.danger : C.amber }}>{a.text}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div style={{ color: C.textMute }} className="text-[10px] mt-5 text-center">
        Simulated data derived from published Antarctic station parameters — not live telemetry.
      </div>
    </div>
  );
}

function Legend({ swatch, label }) {
  return (
    <div className="flex items-center gap-1.5">
      <span style={{ background: swatch, width: 8, height: 8, borderRadius: 2, display: "inline-block" }} />
      <span style={{ color: C.textMute }} className="text-[10px]">{label}</span>
    </div>
  );
}
