#!/usr/bin/env node
/**
 * Updates dynamic GitHub metrics across both Burgundy and Cyber SVG themes
 * and README files from site/data/contributions.json without altering layout,
 * styling, animations, or static bio/project data.
 *
 * Env: INPUT_PATH (default site/data/contributions.json)
 */

import fs from "node:fs";
import path from "node:path";

const INPUT = process.env.INPUT_PATH || "site/data/contributions.json";

if (!fs.existsSync(INPUT)) {
  console.warn(`No snapshot at ${INPUT}; skipping dynamic SVG/README updates.`);
  process.exit(0);
}

const data = JSON.parse(fs.readFileSync(INPUT, "utf8"));
const days = data.days || [];
if (!Array.isArray(days) || days.length === 0) {
  console.warn("Snapshot has no days; skipping dynamic SVG/README updates.");
  process.exit(0);
}

// Derive calendar metrics directly from days (authoritative) + merge profile stats.
let total = 0;
let activeDays = 0;
let run = 0;
let longestStreak = 0;
let peak = days[0];
for (const d of days) {
  total += d.count;
  if (d.count > 0) {
    activeDays++;
    if (++run > longestStreak) longestStreak = run;
    if (!peak || d.count > peak.count) peak = d;
  } else {
    run = 0;
  }
}

const activePct = Math.round((activeDays / days.length) * 100);
const stats = data.stats || {};
const repositories = typeof stats.repositories === "number" ? stats.repositories : 0;
const stars = typeof stats.stars === "number" ? stats.stars : 0;
const mergedPRs = typeof stats.mergedPRs === "number" ? stats.mergedPRs : 0;
const startYear = stats.startYear || 2024;
const endYear = stats.endYear || new Date().getUTCFullYear();
const busiestCount = peak?.count ?? stats.busiestDay?.count ?? 0;

const fmtNum = (n) => Number(n).toLocaleString("en-US");
const totalFmt = fmtNum(total);
const starsFmt = fmtNum(stars);
const prsFmt = fmtNum(mergedPRs);
const reposFmt = fmtNum(repositories);

function replaceElementContentById(svg, id, replacer, filePath) {
  const re = new RegExp(`(<([a-zA-Z0-9:_-]+)\\b[^>]*\\bid="${id}"[^>]*>)([\\s\\S]*?)(</\\2>)`);
  if (!re.test(svg)) {
    throw new Error(`Anchor id="${id}" not found in ${filePath}`);
  }
  return svg.replace(re, (_, open, _tag, inner, close) => {
    const next = typeof replacer === "function" ? replacer(inner) : replacer;
    return `${open}${next}${close}`;
  });
}

function writeIfChanged(filePath, nextContent) {
  const abs = path.resolve(filePath);
  const current = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
  if (current === nextContent) return false;
  fs.writeFileSync(abs, nextContent, "utf8");
  return true;
}

function updateStatsCard(filePath, statusPrefix) {
  let svg = fs.readFileSync(path.resolve(filePath), "utf8");
  svg = replaceElementContentById(svg, "gs-timeframe", `${statusPrefix} | ${startYear}-${endYear}`, filePath);
  svg = replaceElementContentById(svg, "gs-commits-val", totalFmt, filePath);
  svg = replaceElementContentById(svg, "gs-commits-sub", `${activeDays} Active Days (${activePct}%)`, filePath);
  svg = replaceElementContentById(svg, "gs-stars-val", starsFmt, filePath);
  svg = replaceElementContentById(svg, "gs-prs-val", prsFmt, filePath);
  svg = replaceElementContentById(svg, "gs-repos-val", reposFmt, filePath);
  svg = replaceElementContentById(svg, "gs-streak-val", `${longestStreak} DAYS`, filePath);
  svg = replaceElementContentById(svg, "gs-busiest-val", `${busiestCount} COMMITS`, filePath);
  return writeIfChanged(filePath, svg);
}

function updateCommitTitle(filePath) {
  let svg = fs.readFileSync(path.resolve(filePath), "utf8");
  svg = replaceElementContentById(svg, "tc-stats-summary", `${totalFmt} COMMITS · ${activeDays} ACTIVE DAYS`, filePath);
  return writeIfChanged(filePath, svg);
}

function updateAchievementMotif(filePath) {
  let svg = fs.readFileSync(path.resolve(filePath), "utf8");
  svg = replaceElementContentById(
    svg,
    "ach-desc",
    (inner) => inner.replace(/[\d,]+\s+GitHub contributions\./, `${totalFmt} GitHub contributions.`),
    filePath
  );
  svg = replaceElementContentById(svg, "ach-commits-val", totalFmt, filePath);
  return writeIfChanged(filePath, svg);
}

function updateDashboardStack(filePath) {
  let svg = fs.readFileSync(path.resolve(filePath), "utf8");
  svg = replaceElementContentById(svg, "dash-commits-val", totalFmt, filePath);
  svg = replaceElementContentById(svg, "dash-commits-sub", `${activeDays} Active Days`, filePath);
  svg = replaceElementContentById(svg, "dash-repos-val", reposFmt, filePath);
  return writeIfChanged(filePath, svg);
}

const syncSig = [
  days[days.length - 1]?.date || "none",
  total,
  activeDays,
  longestStreak,
  busiestCount,
  stars,
  mergedPRs,
  repositories,
].join("|");

function updateReadmeFile(filePath, isReadmeActive) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) return false;
  let md = fs.readFileSync(abs, "utf8");
  const eol = md.includes("\r\n") ? "\r\n" : "\n";

  const isCyber = md.includes("assets/cyber/");
  const snakeSrc = isCyber ? "assets/cyber/contribution-snake.svg" : "assets/contribution-snake.svg";
  const statsSrc = isCyber ? "assets/cyber/github-stats.svg" : "assets/github-stats.svg";
  const statsPrefix = isCyber ? "GitHub at a glance (Cyber Edition):" : "GitHub at a glance:";

  const snakeAlt = `Animated snake eating real public GitHub contributions for @${data.login || "vaibhav2616"} over the past year: ${totalFmt} contributions, ${activeDays} active days, longest streak ${longestStreak} days, busiest day ${busiestCount} contributions. Re-rendered automatically.`;
  const statsAlt = `${statsPrefix} ${totalFmt} public commits across ${activeDays} active days, ${starsFmt} stars, ${prsFmt} merged pull requests, and ${reposFmt} distributed systems repositories.`;

  md = md.replace(
    new RegExp(`(<img\\s+src="${snakeSrc.replace("/", "\\/")}"[^>]*\\balt=")[^"]*(")`),
    `$1${snakeAlt}$2`
  );
  md = md.replace(
    new RegExp(`(<img\\s+src="${statsSrc.replace("/", "\\/")}"[^>]*\\balt=")[^"]*(")`),
    `$1${statsAlt}$2`
  );

  // Subtle invisible marker in README.md only when telemetry data changes,
  // ensuring GitHub invalidates rendered README HTML/Camo cache cleanly.
  if (isReadmeActive) {
    const marker = `<!-- telemetry-sync: ${syncSig} -->`;
    if (/<!-- telemetry-sync: [^>]+ -->/.test(md)) {
      md = md.replace(/<!-- telemetry-sync: [^>]+ -->/, marker);
    } else {
      md = md.replace(/\s*$/, `${eol}${marker}`);
    }
  }

  return writeIfChanged(filePath, md);
}

const changed = [];
const updates = [
  ["assets/github-stats.svg", () => updateStatsCard("assets/github-stats.svg", "SYSTEM ACTIVE")],
  ["assets/cyber/github-stats.svg", () => updateStatsCard("assets/cyber/github-stats.svg", "SYSTEM ONLINE")],
  ["assets/title-commits.svg", () => updateCommitTitle("assets/title-commits.svg")],
  ["assets/cyber/title-commits.svg", () => updateCommitTitle("assets/cyber/title-commits.svg")],
  ["assets/achievement-motif.svg", () => updateAchievementMotif("assets/achievement-motif.svg")],
  ["assets/cyber/achievement-motif.svg", () => updateAchievementMotif("assets/cyber/achievement-motif.svg")],
  ["assets/id-dashboard-stack.svg", () => updateDashboardStack("assets/id-dashboard-stack.svg")],
  ["assets/cyber/id-dashboard-stack.svg", () => updateDashboardStack("assets/cyber/id-dashboard-stack.svg")],
  ["README.md", () => updateReadmeFile("README.md", true)],
  ["README_CYBER.md", () => updateReadmeFile("README_CYBER.md", false)],
  ["README_BURGUNDY.md", () => updateReadmeFile("README_BURGUNDY.md", false)],
];

for (const [label, fn] of updates) {
  if (fn()) changed.push(label);
}

console.log(
  changed.length > 0
    ? `Updated dynamic telemetry (${totalFmt} commits, ${activeDays} active days, ${longestStreak}d streak, ${starsFmt} stars, ${prsFmt} PRs, ${reposFmt} repos) in: ${changed.join(", ")}`
    : "All dynamic SVGs and READMEs already up to date."
);
