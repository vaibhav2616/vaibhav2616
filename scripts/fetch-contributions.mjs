#!/usr/bin/env node
/**
 * Writes site/data/contributions.json from a GitHub user's PUBLIC
 * (or authenticated, if GH_PAT is set) contribution calendar and profile stats.
 *
 * - With GH_PAT / GH_TOKEN / GITHUB_TOKEN set, uses the GraphQL API for exact
 *   calendar counts, owned repositories, stars, and merged PRs.
 * - Without a token (or if GraphQL fails), falls back to the public calendar
 *   fragment at github.com/users/<login>/contributions plus GitHub REST API.
 * - Compares the normalized snapshot against the existing file and leaves it
 *   untouched if no data changed, preventing noisy empty commits on cron runs.
 * - If fetching fails, keeps the existing snapshot untouched and exits 0.
 *
 * Env: GH_USERNAME (default vaibhav2616), GH_PAT / GH_TOKEN / GITHUB_TOKEN,
 *      OUTPUT_PATH (default site/data/contributions.json)
 */

import fs from "node:fs";
import path from "node:path";

const LOGIN = process.env.GH_USERNAME || "vaibhav2616";
const TOKEN = process.env.GH_PAT || process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const OUTPUT = process.env.OUTPUT_PATH || "site/data/contributions.json";

const HEADERS_BASE = {
  "User-Agent": "vaibhav2616-profile-telemetry",
  Accept: "application/vnd.github+json",
};

function readExisting(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function computeCalendarStats(days) {
  let total = 0;
  let activeDays = 0;
  let run = 0;
  let longestStreak = 0;
  let bestEnd = -1;
  let peak = days[0];

  days.forEach((d, i) => {
    total += d.count;
    if (d.count > 0) {
      activeDays++;
      if (++run > longestStreak) {
        longestStreak = run;
        bestEnd = i;
      }
      if (!peak || d.count > peak.count) peak = d;
    } else {
      run = 0;
    }
  });

  const bestStart = bestEnd >= 0 ? bestEnd - longestStreak + 1 : -1;
  return {
    total,
    activeDays,
    totalDays: days.length,
    activePct: days.length > 0 ? Math.round((activeDays / days.length) * 100) : 0,
    longestStreak,
    longestStreakStart: bestStart >= 0 ? days[bestStart].date : null,
    longestStreakEnd: bestEnd >= 0 ? days[bestEnd].date : null,
    busiestDay: peak ? { date: peak.date, count: peak.count } : { date: null, count: 0 },
  };
}

async function viaGraphQL() {
  const calendarQuery = `
    query($login: String!, $cursor: String) {
      user(login: $login) {
        createdAt
        followers { totalCount }
        pullRequests(states: MERGED) { totalCount }
        repositories(first: 100, ownerAffiliations: OWNER, after: $cursor) {
          totalCount
          pageInfo { hasNextPage endCursor }
          nodes { stargazerCount forkCount isFork }
        }
        contributionsCollection {
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
                contributionLevel
              }
            }
          }
        }
      }
    }
  `;

  const reposPageQuery = `
    query($login: String!, $cursor: String!) {
      user(login: $login) {
        repositories(first: 100, ownerAffiliations: OWNER, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes { stargazerCount forkCount isFork }
        }
      }
    }
  `;

  async function gql(query, variables) {
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        ...HEADERS_BASE,
        Authorization: `bearer ${TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`GraphQL ${res.status}`);
    const json = await res.json();
    if (json.errors) throw new Error(JSON.stringify(json.errors));
    return json.data.user;
  }

  const user = await gql(calendarQuery, { login: LOGIN, cursor: null });
  if (!user) throw new Error(`User ${LOGIN} not found`);

  const levels = {
    NONE: 0,
    FIRST_QUARTILE: 1,
    SECOND_QUARTILE: 2,
    THIRD_QUARTILE: 3,
    FOURTH_QUARTILE: 4,
  };

  const cal = user.contributionsCollection.contributionCalendar;
  const days = cal.weeks.flatMap((w) =>
    w.contributionDays.map((d) => ({
      date: d.date,
      count: d.contributionCount,
      level: levels[d.contributionLevel] ?? 0,
    }))
  );

  let stars = 0;
  let forks = 0;
  const allNodes = [...(user.repositories.nodes || [])];
  let pageInfo = user.repositories.pageInfo;

  while (pageInfo?.hasNextPage && pageInfo?.endCursor) {
    const nextUser = await gql(reposPageQuery, { login: LOGIN, cursor: pageInfo.endCursor });
    allNodes.push(...(nextUser.repositories.nodes || []));
    pageInfo = nextUser.repositories.pageInfo;
  }

  for (const repo of allNodes) {
    stars += repo.stargazerCount || 0;
    forks += repo.forkCount || 0;
  }

  return {
    days: days.sort((a, b) => a.date.localeCompare(b.date)),
    profile: {
      createdAt: user.createdAt,
      followers: user.followers?.totalCount ?? 0,
      repositories: user.repositories.totalCount ?? allNodes.length,
      stars,
      forks,
      mergedPRs: user.pullRequests?.totalCount ?? 0,
    },
  };
}

async function viaPublicCalendar() {
  const res = await fetch(`https://github.com/users/${LOGIN}/contributions`, {
    headers: { "User-Agent": HEADERS_BASE["User-Agent"] },
  });
  if (!res.ok) throw new Error(`Calendar ${res.status}`);
  const html = await res.text();

  const counts = new Map();
  for (const m of html.matchAll(/<tool-tip[^>]*\bfor="([^"]+)"[^>]*>([^<]*)</g)) {
    const n = m[2].trim().match(/^(\d+)\s+contribution/);
    counts.set(m[1], n ? Number(n[1]) : 0);
  }

  const days = [];
  for (const m of html.matchAll(/<td[^>]*class="ContributionCalendar-day"[^>]*>/g)) {
    const tag = m[0];
    const date = tag.match(/data-date="([^"]+)"/)?.[1];
    const id = tag.match(/\bid="([^"]+)"/)?.[1];
    const level = Number(tag.match(/data-level="(\d)"/)?.[1] ?? 0);
    if (date) days.push({ date, count: counts.get(id) ?? 0, level });
  }
  if (days.length < 300) throw new Error(`Only parsed ${days.length} days`);
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

async function viaRestProfile(prevProfile) {
  const headers = TOKEN
    ? { ...HEADERS_BASE, Authorization: `Bearer ${TOKEN}` }
    : HEADERS_BASE;

  const userRes = await fetch(`https://api.github.com/users/${LOGIN}`, { headers });
  if (!userRes.ok) throw new Error(`REST user ${userRes.status}`);
  const user = await userRes.json();

  const repos = [];
  for (let page = 1; page <= 10; page++) {
    const rRes = await fetch(
      `https://api.github.com/users/${LOGIN}/repos?per_page=100&type=owner&page=${page}`,
      { headers }
    );
    if (!rRes.ok) throw new Error(`REST repos ${rRes.status}`);
    const chunk = await rRes.json();
    if (!Array.isArray(chunk) || chunk.length === 0) break;
    repos.push(...chunk);
    if (chunk.length < 100) break;
  }

  const stars = repos.reduce((sum, r) => sum + (r.stargazerCount ?? r.stargazers_count ?? 0), 0);
  const forks = repos.reduce((sum, r) => sum + (r.forks_count ?? 0), 0);

  let mergedPRs = prevProfile?.mergedPRs ?? 0;
  try {
    const prRes = await fetch(
      `https://api.github.com/search/issues?q=author:${encodeURIComponent(LOGIN)}+type:pr+is:merged`,
      { headers }
    );
    if (prRes.ok) {
      const prJson = await prRes.json();
      if (typeof prJson.total_count === "number") mergedPRs = prJson.total_count;
    }
  } catch {
    // Keep prior mergedPRs if search endpoint is rate-limited.
  }

  return {
    createdAt: user.created_at,
    followers: user.followers ?? 0,
    repositories: user.public_repos ?? repos.length,
    stars,
    forks,
    mergedPRs,
  };
}

function stableSnapshot(obj) {
  if (!obj) return null;
  return JSON.stringify({
    login: obj.login,
    total: obj.total,
    stats: obj.stats || null,
    days: obj.days,
  });
}

async function main() {
  const file = path.resolve(OUTPUT);
  const existing = readExisting(file);

  let days;
  let profile;
  let method;

  try {
    if (!TOKEN) throw new Error("no token");
    const gqlResult = await viaGraphQL();
    days = gqlResult.days;
    profile = gqlResult.profile;
    method = "GitHub GraphQL API";
  } catch (err) {
    if (TOKEN) console.warn(`GraphQL failed (${err.message}); trying public calendar + REST`);
    try {
      days = await viaPublicCalendar();
      method = "public GitHub contribution calendar + REST API";
    } catch (err2) {
      console.warn(`Could not refresh contributions (${err2.message}); keeping existing snapshot.`);
      return;
    }

    try {
      profile = await viaRestProfile(existing?.stats);
    } catch (err3) {
      console.warn(`Could not refresh REST profile stats (${err3.message}); keeping prior profile stats.`);
      profile = existing?.stats
        ? {
            createdAt: existing.stats.createdAt ?? "2024-08-12T05:06:41Z",
            followers: existing.stats.followers ?? 0,
            repositories: existing.stats.repositories ?? 0,
            stars: existing.stats.stars ?? 0,
            forks: existing.stats.forks ?? 0,
            mergedPRs: existing.stats.mergedPRs ?? 0,
          }
        : {
            createdAt: "2024-08-12T05:06:41Z",
            followers: 0,
            repositories: 0,
            stars: 0,
            forks: 0,
            mergedPRs: 0,
          };
    }
  }

  const calStats = computeCalendarStats(days);
  const startYear = profile.createdAt ? new Date(profile.createdAt).getUTCFullYear() : 2024;
  const endYear = Math.max(startYear, new Date().getUTCFullYear());

  const out = {
    source: `github.com/${LOGIN}`,
    method,
    login: LOGIN,
    fetchedAt: new Date().toISOString(),
    total: calStats.total,
    stats: {
      ...calStats,
      repositories: profile.repositories,
      stars: profile.stars,
      forks: profile.forks,
      mergedPRs: profile.mergedPRs,
      followers: profile.followers,
      createdAt: profile.createdAt,
      startYear,
      endYear,
    },
    days,
  };

  if (existing && stableSnapshot(existing) === stableSnapshot(out)) {
    console.log(`No telemetry changes for @${LOGIN} (${out.total} contributions); keeping existing snapshot.`);
    return;
  }

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n", "utf8");
  console.log(
    `Wrote ${days.length} days (${out.total} contributions, ${out.stats.repositories} repos, ${out.stats.stars} stars, ${out.stats.mergedPRs} merged PRs) via ${method} → ${OUTPUT}`
  );
}

main();
