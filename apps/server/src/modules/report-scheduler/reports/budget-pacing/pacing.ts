// apps/server/src/modules/report-scheduler/reports/budget-pacing/pacing.ts
//
// The pacing math and number formatting of the budget MTD post, ported unchanged from the
// legacy job (jobs/handlers/budget_checker_configuration.ts). The one difference: dates come
// from the caller's Pacific "today" instead of the server clock, so a late send time cannot
// report the wrong day.

import type { BudgetPacingData } from '@argos/types';

/** +/- 10% of budget is "on track". */
export const THRESHOLD = 0.1;

// Week-over-week "steady" tolerance for the trend label (independent of THRESHOLD).
const TREND_STEADY_BAND = 0.10;

export const money = (val: number): string =>
  '$' + Math.round(val).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export const getPercentDiff = (current: number, target: number): string => {
  if (target === 0) return 'N/A';
  const diff = current - target;
  const sign = diff > 0 ? '+' : '-';
  const ratio = Math.abs(diff) / target;
  return `${sign}${(ratio * 100).toFixed(0)}%`;
};

/** A 'YYYY-MM-DD' as a Date at local midnight, so the getters below read that calendar day. */
export function fromYMD(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
}

// Local-date → 'YYYY-MM-DD' (matches Google Ads segments.date string form).
export function toYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const daysInMonth = (date: Date): number =>
  new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();

export const monthName = (date: Date): string => date.toLocaleString('en-US', { month: 'long' });

// `count` date strings ending at (end - skip days), walking backwards.
function windowDates(end: Date, count: number, skip = 0): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(end);
    d.setDate(end.getDate() - skip - i);
    out.push(toYMD(d));
  }
  return out;
}

/**
 * The first day to fetch so both 7-day windows are covered even early in the month: the
 * earlier of the 1st and 13 days before `end`.
 */
export function fetchStart(end: Date): Date {
  const firstOfMonth = new Date(end.getFullYear(), end.getMonth(), 1);
  const fourteenBack = new Date(end);
  fourteenBack.setDate(end.getDate() - 13);
  return fourteenBack < firstOfMonth ? fourteenBack : firstOfMonth;
}

// Core pacing math shared by Google and Bing.
// `end` is the last COMPLETE day (yesterday). `dailyCosts` maps 'YYYY-MM-DD' -> spend.
export function computePacing(dailyCosts: Map<string, number>, end: Date): BudgetPacingData {
  const firstOfMonth = new Date(end.getFullYear(), end.getMonth(), 1);
  const firstOfMonthYMD = toYMD(firstOfMonth);

  // MTD = spend on dates >= first of month (string compare is safe for YYYY-MM-DD).
  let MTDCost = 0;
  for (const [dateStr, cost] of dailyCosts.entries()) {
    if (dateStr >= firstOfMonthYMD) MTDCost += cost;
  }

  // Earliest observed date → proxy for "account start", so brand-new accounts
  // divide by days that could have spent, not a full 7.
  let firstSeen: string | null = null;
  for (const dateStr of dailyCosts.keys()) {
    if (firstSeen === null || dateStr < firstSeen) firstSeen = dateStr;
  }

  const recentDates = windowDates(end, 7, 0);   // yesterday ... yesterday-6
  const priorDates = windowDates(end, 7, 7);    // yesterday-7 ... yesterday-13

  const sum = (dates: string[]) => dates.reduce((s, ds) => s + (dailyCosts.get(ds) ?? 0), 0);
  const validCount = (dates: string[]) =>
    firstSeen === null ? 0 : dates.filter((ds) => ds >= firstSeen!).length;

  const recentDivisor = validCount(recentDates);
  const priorDivisor = validCount(priorDates);
  const recentPace = recentDivisor > 0 ? sum(recentDates) / recentDivisor : 0;
  const priorPace = priorDivisor > 0 ? sum(priorDates) / priorDivisor : 0;

  const EPS = 0.005;
  const trendPct = priorPace > EPS ? recentPace / priorPace - 1 : null;

  // dayCount = days elapsed this month (1st → yesterday), clamped at 0 (0 on the 1st).
  const msPerDay = 1000 * 60 * 60 * 24;
  const dayCount = Math.max(0, Math.floor((end.getTime() - firstOfMonth.getTime()) / msPerDay) + 1);

  return { MTDCost, recentPace, priorPace, trendPct, dayCount };
}

// Human-readable trend annotation for the Actuals line.
export function trendLabel(p: BudgetPacingData): string {
  if (p.recentPace === 0) return 'no recent spend';
  if (p.trendPct === null) return '⚡ new/ramping';
  if (Math.abs(p.trendPct) <= TREND_STEADY_BAND) return '→ steady';
  const n = Math.round(Math.abs(p.trendPct) * 100);
  return p.trendPct > 0 ? `↑ up ${n}%` : `↓ down ${n}%`;
}

/** The status line for one platform against its budget. */
export function budgetStatus(mtdCost: number, expectedCost: number, budget: number): string {
  const compare = budget > 0 ? (expectedCost - budget) / budget : 0;
  const detail = `(${getPercentDiff(expectedCost, budget)} | ${money(expectedCost - budget)})`;
  if (mtdCost === 0) return '⛔ No spend activity yet';
  if (compare > THRESHOLD) return `🔴 Ahead of budget by: ${detail}`;
  if (compare < -1 * THRESHOLD) return `🔴 Behind budget by: ${detail}`;
  return `🟢 On track within budget by: ${detail}`;
}
