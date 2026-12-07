#!/usr/bin/env node
/**
 * Renders both Burgundy (assets/contribution-snake.svg) and Cyber
 * (assets/cyber/contribution-snake.svg) heatmap SVGs for the profile README
 * from the real contribution snapshot in site/data/contributions.json.
 * No data is invented: if the snapshot is missing, exits without touching SVGs.
 *
 * Env: INPUT_PATH (default site/data/contributions.json),
 *      OUTPUT_PATH (optional single-file override),
 *      THEME ("burgundy" | "cyber", optional when OUTPUT_PATH is set)
 */

import fs from "node:fs";
import path from "node:path";

const INPUT = process.env.INPUT_PATH || "site/data/contributions.json";
const CUSTOM_OUTPUT = process.env.OUTPUT_PATH;
const CUSTOM_THEME = process.env.THEME;

const W = 1200;
const H = 410;
const CELL = 15;
const GAP = 4;
const STEP = CELL + GAP;
const GRID_X = 118;
const GRID_Y = 182;

const THEMES = {
  burgundy: {
    output: "assets/contribution-snake.svg",
    bgTop: "#190B12",
    bgBottom: "#10070C",
    glowPrimary: "#701A3D",
    glowSecondary: "#451126",
    borderStroke: "#C77B9B",
    eyebrowColor: "#C77B9B",
    titleColor: "#F8F0F3",
    accentColor: "#E5B5C7",
    mutedColor: "#B6A3AC",
    levels: ["#1C0C15", "#451126", "#701A3D", "#A12556", "#E5B5C7"],
    snakeEyeFill: "#10070C",
    snakeColor: (seg) => (seg === 0 ? "#F8F0F3" : seg < 3 ? "#E5B5C7" : seg < 6 ? "#C77B9B" : "#A12556"),
  },
  cyber: {
    output: "assets/cyber/contribution-snake.svg",
    bgTop: "#070b16",
    bgBottom: "#070b16",
    glowPrimary: "#247bff",
    glowSecondary: "#1e3554",
    borderStroke: "#4d9fff",
    eyebrowColor: "#4d9fff",
    titleColor: "#f2f5ff",
    accentColor: "#00e5ff",
    mutedColor: "#8e9db9",
    levels: ["#0b1323", "#1e3554", "#247bff", "#3d93ff", "#00e5ff"],
    snakeEyeFill: "#070b16",
    snakeColor: (seg) => (seg === 0 ? "#f2f5ff" : seg < 3 ? "#00e5ff" : seg < 6 ? "#4d9fff" : "#3d93ff"),
  },
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const toDate = (iso) => new Date(`${iso}T00:00:00Z`);
const fmt = (d) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

if (!fs.existsSync(INPUT)) {
  console.warn(`No snapshot at ${INPUT}; leaving heatmap SVGs unchanged.`);
  process.exit(0);
}
const data = JSON.parse(fs.readFileSync(INPUT, "utf8"));
const days = data.days;
if (!Array.isArray(days) || days.length === 0) {
  console.warn("Snapshot has no days; leaving heatmap SVGs unchanged.");
  process.exit(0);
}

/* ---- Stats (computed from the real data only) ---- */
let total = 0;
let active = 0;
let run = 0;
let best = 0;
let bestEnd = -1;
let peak = days[0];
days.forEach((d, i) => {
  total += d.count;
  if (d.count > 0) {
    active++;
    if (++run > best) {
      best = run;
      bestEnd = i;
    }
    if (d.count > peak.count) peak = d;
  } else {
    run = 0;
  }
});
const bestStart = bestEnd - best + 1;
const first = toDate(days[0].date);
const last = toDate(days[days.length - 1].date);
const fetched = data.fetchedAt ? fmt(new Date(data.fetchedAt)) : fmt(last);

/* ---- Grid & Snake Geometry (shared across themes) ---- */
const offset = first.getUTCDay();
const pos = (i) => {
  const week = Math.floor((i + offset) / 7);
  const dow = (i + offset) % 7;
  return { week, dow, x: GRID_X + week * STEP, y: GRID_Y + dow * STEP };
};
const label = (d) => `${d.count} contribution${d.count === 1 ? "" : "s"} · ${fmt(toDate(d.date))}`;

const weeksCount = Math.floor((days.length - 1 + offset) / 7) + 1;
const center = (week, dow) => [GRID_X + week * STEP + CELL / 2, GRID_Y + dow * STEP + CELL / 2];
const route = [];
for (let w = 0; w < weeksCount; w++) {
  for (let r = 0; r < 7; r++) route.push(center(w, w % 2 === 0 ? r : 6 - r));
}
const [fx, fy] = route[0];
const [lx, ly] = route[route.length - 1];
route.unshift([fx, fy - STEP]);
route.push([lx + STEP, ly]);
const SNAKE_DT = 0.055;
const SNAKE_BEGIN = 2.4;
const runTime = (route.length - 1) * SNAKE_DT;
const loop = runTime + 3.5;
const runFrac = (runTime / loop).toFixed(4);
const routeD = "M" + route.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" L");

const routeIndex = (i) => {
  const { week, dow } = pos(i);
  return week * 7 + (week % 2 === 0 ? dow : 6 - dow) + 1;
};

/* ---- Month labels ---- */
const monthLabels = [];
let lastMonth = -1;
days.forEach((d, i) => {
  const m = toDate(d.date).getUTCMonth();
  if (m === lastMonth) return;
  lastMonth = m;
  monthLabels.push({ col: Math.floor((i + offset) / 7), text: MONTHS[m] });
});
if (monthLabels.length > 1 && monthLabels[1].col - monthLabels[0].col < 3) monthLabels.shift();
const monthSvg = monthLabels
  .map(({ col, text }) => `<text x="${GRID_X + col * STEP}" y="${GRID_Y - 12}">${text}</text>`)
  .join("");

const statsList = [
  ["CONTRIBUTIONS", total.toLocaleString("en-US"), `${MONTHS[first.getUTCMonth()]} ${first.getUTCFullYear()} – ${MONTHS[last.getUTCMonth()]} ${last.getUTCFullYear()}`],
  ["ACTIVE DAYS", String(active), `of ${days.length} days`],
  ["LONGEST STREAK", String(best), "consecutive days"],
  ["BUSIEST DAY", String(peak.count), fmt(toDate(peak.date))],
];

function renderHeatmap(theme) {
  const levels = theme.levels;

  const cellsSvg = days
    .map((d, i) => {
      const { week, dow, x, y } = pos(i);
      const delay = (0.3 + (week + dow * 1.6) * 0.018).toFixed(3);
      const glow = d.level === 4 ? ' filter="url(#hm-glow)"' : "";
      const color = levels[d.level] ?? levels[0];
      const eat =
        d.count > 0
          ? `<animate attributeName="fill" values="${color};${levels[0]}" keyTimes="0;${((routeIndex(i) * SNAKE_DT) / loop).toFixed(4)}" calcMode="discrete" dur="${loop.toFixed(2)}s" begin="${SNAKE_BEGIN}s" repeatCount="indefinite"/>`
          : "";
      return `<rect class="hm-c" style="animation-delay:${delay}s" x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="3.5" fill="${color}"${glow}><title>${label(d)}</title>${eat}</rect>`;
    })
    .join("\n    ");

  let streakSvg = "";
  if (best > 1) {
    const startPos = pos(bestStart);
    const labelX = Math.min(startPos.x, W - 360);
    streakSvg = `<g class="hm-fade" style="animation-delay:2.6s">
      <path d="M${startPos.x + CELL / 2} ${GRID_Y + 7 * STEP - 2} V ${GRID_Y + 7 * STEP + 10}" stroke="${theme.accentColor}" stroke-opacity=".6"/>
      <text class="hm-mono" x="${labelX}" y="${GRID_Y + 7 * STEP + 24}" font-size="10.5" letter-spacing="1.6" fill="${theme.accentColor}">LONGEST STREAK · ${best} DAYS · ${fmt(toDate(days[bestStart].date)).toUpperCase()} – ${fmt(toDate(days[bestEnd].date)).toUpperCase()}</text>
    </g>`;
  }

  const SEGMENTS = 9;
  const snakeSvg = Array.from({ length: SEGMENTS }, (_, k) => {
    const seg = SEGMENTS - 1 - k;
    const size = CELL - seg * 0.9;
    const fill = theme.snakeColor(seg);
    const op = (1 - seg * 0.06).toFixed(2);
    const glow = seg === 0 ? ' filter="url(#hm-glow)"' : "";
    const begin = (SNAKE_BEGIN + seg * SNAKE_DT).toFixed(3);
    const eyes =
      seg === 0
        ? `<circle cx="${(size / 2 - 4).toFixed(1)}" cy="-2.5" r="1.3" fill="${theme.snakeEyeFill}"/><circle cx="${(size / 2 - 4).toFixed(1)}" cy="2.5" r="1.3" fill="${theme.snakeEyeFill}"/>`
        : "";
    return `<g opacity="0"${glow}>
      <animateMotion path="${routeD}" rotate="auto" dur="${loop.toFixed(2)}s" begin="${begin}s" repeatCount="indefinite" calcMode="linear" keyPoints="0;1;1" keyTimes="0;${runFrac};1"/>
      <animate attributeName="opacity" values="${op};0" keyTimes="0;${runFrac}" calcMode="discrete" dur="${loop.toFixed(2)}s" begin="${begin}s" repeatCount="indefinite"/>
      <rect x="${(-size / 2).toFixed(1)}" y="${(-size / 2).toFixed(1)}" width="${size.toFixed(1)}" height="${size.toFixed(1)}" rx="${(size / 2.6).toFixed(1)}" fill="${fill}"/>${eyes}
    </g>`;
  }).join("\n    ");

  const statsSvg = statsList
    .map(([statLabel, value, sub], i) => {
      const x = 610 + i * 150;
      return `<g transform="translate(${x} 58)">
      <text class="hm-mono" font-size="10" letter-spacing="1.8" fill="${theme.eyebrowColor}">${statLabel}</text>
      <text class="hm-serif" y="44" font-size="36" font-weight="300" fill="${theme.titleColor}">${value}</text>
      <text class="hm-mono" y="64" font-size="9.5" fill="${theme.mutedColor}">${sub}</text>
    </g>`;
    })
    .join("\n    ");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="hm-title hm-desc">
  <title id="hm-title">GitHub contributions for @${esc(data.login || "vaibhav2616")}</title>
  <desc id="hm-desc">${total} contributions from ${fmt(first)} to ${fmt(last)}: ${active} active days, longest streak ${best} days, busiest day ${peak.count} contributions on ${fmt(toDate(peak.date))}. Source: public GitHub contribution calendar, snapshot ${fetched}.</desc>
  <defs>
    <linearGradient id="hm-bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${theme.bgTop}"/><stop offset="1" stop-color="${theme.bgBottom}"/>
    </linearGradient>
    <radialGradient id="hm-light" cx="88%" cy="0%" r="70%">
      <stop offset="0" stop-color="${theme.glowPrimary}" stop-opacity=".55"/><stop offset="1" stop-color="${theme.glowSecondary}" stop-opacity="0"/>
    </radialGradient>
    <filter id="hm-glow" x="-60%" y="-60%" width="220%" height="220%">
      <feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <style>
    .hm-serif { font-family: Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif; }
    .hm-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; }
    .hm-c { transform-box: fill-box; transform-origin: center; animation: hm-in .8s cubic-bezier(.34,1.56,.64,1) both; }
    .hm-fade { animation: hm-fade 1.2s ease both; }
    @keyframes hm-in { from { opacity: 0; transform: scale(.2); } to { opacity: 1; transform: none; } }
    @keyframes hm-fade { from { opacity: 0; } to { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .hm-c, .hm-fade { animation: none; } .hm-motion { display: none; } }
  </style>

  <rect width="${W}" height="${H}" rx="20" fill="url(#hm-bg)"/>
  <rect width="${W}" height="${H}" rx="20" fill="url(#hm-light)"/>
  <rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="19.5" fill="none" stroke="${theme.borderStroke}" stroke-opacity=".16"/>

  <g class="hm-fade">
    <text class="hm-mono" x="56" y="68" font-size="11" letter-spacing="2.6" fill="${theme.eyebrowColor}">COMMIT LOG · REAL GITHUB ACTIVITY</text>
    <text class="hm-serif" x="54" y="110" font-size="27" font-weight="300" fill="${theme.titleColor}">A year of building, <tspan font-style="italic" fill="${theme.accentColor}">one commit</tspan> at a time.</text>
    ${statsSvg}
  </g>

  <g class="hm-mono" font-size="10.5" fill="${theme.mutedColor}">${monthSvg}</g>
  <g class="hm-mono" font-size="10" fill="${theme.mutedColor}" text-anchor="end">
    <text x="106" y="212">Mon</text>
    <text x="106" y="250">Wed</text>
    <text x="106" y="288">Fri</text>
  </g>

  <!-- Heatmap grid -->
  <g>
    ${cellsSvg}
  </g>

  <!-- Longest streak annotation -->
  ${streakSvg}

  <!-- Snake (9 segments) -->
  <g class="hm-motion">
    ${snakeSvg}
  </g>

  <!-- Legend & caption -->
  <g class="hm-fade">
    <text class="hm-mono" x="56" y="382" font-size="10.5" fill="${theme.mutedColor}">Source: public GitHub contribution calendar for @${esc(data.login || "vaibhav2616")} · snapshot ${fetched} · refreshed automatically</text>
    <text class="hm-mono" x="984" y="382" font-size="10.5" fill="${theme.mutedColor}">Less</text>
    <rect x="1020" y="372" width="12" height="12" rx="3" fill="${levels[0]}"/><rect x="1038" y="372" width="12" height="12" rx="3" fill="${levels[1]}"/><rect x="1056" y="372" width="12" height="12" rx="3" fill="${levels[2]}"/><rect x="1074" y="372" width="12" height="12" rx="3" fill="${levels[3]}"/><rect x="1092" y="372" width="12" height="12" rx="3" fill="${levels[4]}"/>
    <text class="hm-mono" x="1114" y="382" font-size="10.5" fill="${theme.mutedColor}">More</text>
  </g>
</svg>
`;
}

const jobs = CUSTOM_OUTPUT
  ? [[THEMES[CUSTOM_THEME] || THEMES.burgundy, CUSTOM_OUTPUT]]
  : Object.values(THEMES).map((t) => [t, t.output]);

for (const [theme, outPath] of jobs) {
  const svg = renderHeatmap(theme);
  const target = path.resolve(outPath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const existing = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : null;
  if (existing === svg) {
    console.log(`Heatmap SVG unchanged (${total} contributions) → ${outPath}`);
    continue;
  }
  fs.writeFileSync(target, svg, "utf8");
  console.log(`Rendered heatmap SVG (${total} contributions) → ${outPath}`);
}
