// apps/server/src/modules/report-scheduler/reports/budget-pacing/message.ts
//
// The Slack blocks of one account's budget post. Same content as the legacy job's
// processAccount, split out so it can be built and checked without calling an ad platform.

import type { BudgetPacingData, SlackReportMessage } from '@argos/types';
import { budgetStatus, money, THRESHOLD, trendLabel } from './pacing';

interface AccountPacing {
  /** Website name, or the client name when the website has none. */
  name: string;
  month: string;
  daysLeft: number;
  google: BudgetPacingData;
  googleBudget: number;
  /** Present only when the account has an active Bing account with a budget this month. */
  bing: BudgetPacingData | null;
  bingBudget: number;
}

const section = (text: string) => ({ type: 'section', text: { type: 'mrkdwn', text } });

const projected = (p: BudgetPacingData, daysLeft: number) => p.MTDCost + daysLeft * p.recentPace;

/** null when there is nothing to say: no budget set and no spend this month. */
export function buildAccountMessage(a: AccountPacing): SlackReportMessage | null {
  const googleExpected = projected(a.google, a.daysLeft);
  const bingExpected = a.bing ? projected(a.bing, a.daysLeft) : 0;
  const hasBing = a.bing !== null && a.bingBudget > 0;
  const blocks: unknown[] = [];

  if (a.googleBudget > 0 || a.bingBudget > 0) {
    const totalBudget = a.googleBudget + a.bingBudget;
    const totalMTD = a.google.MTDCost + (a.bing?.MTDCost ?? 0);
    const totalExpected = googleExpected + bingExpected;
    const targetPace = (budget: number, mtd: number) => (a.daysLeft > 0 ? (budget - mtd) / a.daysLeft : 0);

    const totalCompare = totalBudget > 0 ? (totalExpected - totalBudget) / totalBudget : 0;
    let overallContext = '';
    if (totalCompare > 2 * THRESHOLD) overallContext = 'Significant overspend requires urgent review.';
    else if (totalCompare < -2 * THRESHOLD) overallContext = 'Underspend may risk not fully utilizing allocated budget.';
    if (totalMTD === 0) overallContext = 'Campaign not yet spending – check campaign activation or pacing issues.';

    blocks.push(section(`*Budget Alert (${a.month})*\n\n`));
    blocks.push(section(`*Google Ads*\n${budgetStatus(a.google.MTDCost, googleExpected, a.googleBudget)}\n`));
    if (hasBing) {
      blocks.push(section(`*Bing Ads*\n${budgetStatus(a.bing!.MTDCost, bingExpected, a.bingBudget)}\n`));
    }

    let targets = `🎯 *Targets*\n(Google Ads) Budget: *${money(a.googleBudget)}* | Target Pace: *${money(targetPace(a.googleBudget, a.google.MTDCost))}/day*\n`;
    if (hasBing) {
      targets += `(Bing Ads) Budget: *${money(a.bingBudget)}* | Target Pace: *${money(targetPace(a.bingBudget, a.bing!.MTDCost))}/day*\n`;
    }
    blocks.push(section(targets));

    let actuals = `📊 *Actuals*\n(Google Ads) MTD Spend: *${money(a.google.MTDCost)}* | 7-day avg: *${money(a.google.recentPace)}/day* (${trendLabel(a.google)})\n`;
    if (hasBing) {
      actuals += `(Bing Ads) MTD Spend: *${money(a.bing!.MTDCost)}* | 7-day avg: *${money(a.bing!.recentPace)}/day* (${trendLabel(a.bing!)})\n`;
    }
    blocks.push(section(actuals));

    let forecast = `🔍 *Forecast*\n(Google Ads) Projected EoM Cost: *${money(googleExpected)}*\n`;
    if (hasBing) forecast += `(Bing Ads) Projected EoM Cost: *${money(bingExpected)}*\n`;
    blocks.push(section(forecast));

    if (hasBing) blocks.push(section(`💰 *Total Budget: ${money(totalBudget)}*`));

    blocks.push({
      type: 'context',
      elements: [{
        type: 'mrkdwn',
        text: `Website: *${a.name}*. ${overallContext}\nOn track = within +/- 10% of budget.\n7-day avg = Average daily spend over the last 7 complete calendar days (weekends included). Projected EoM = Spend so far + (7-day avg × days left). Trend ↑↓ compares the last 7 days to the previous 7, but does not change the projection.`,
      }],
    });
    blocks.push({ type: 'divider' });
    return { text: `Budget Alert (${a.month}) – ${a.name}`, blocks };
  }

  // No budget set: report actual spend only, and only if there is any.
  const bingSpend = a.bing !== null && a.bing.MTDCost > 0;
  if (a.google.MTDCost <= 0 && !bingSpend) return null;

  blocks.push(section(`*Budget Alert (${a.month})*\nNo budget set - reporting actual spend only\n\n`));

  let actuals = `📊 *Actuals*\n(Google Ads) MTD Spend: *${money(a.google.MTDCost)}* | 7-day avg: *${money(a.google.recentPace)}/day* (${trendLabel(a.google)})\n`;
  if (bingSpend) {
    actuals += `(Bing Ads) MTD Spend: *${money(a.bing!.MTDCost)}* | 7-day avg: *${money(a.bing!.recentPace)}/day* (${trendLabel(a.bing!)})\n`;
  }
  blocks.push(section(actuals));

  let forecast = `🔍 *Forecast*\n(Google Ads) Projected EoM Cost: *${money(googleExpected)}*\n`;
  if (bingSpend) forecast += `(Bing Ads) Projected EoM Cost: *${money(bingExpected)}*\n`;
  blocks.push(section(forecast));

  blocks.push({
    type: 'context',
    elements: [{
      type: 'mrkdwn',
      text: `Website: *${a.name}*. No budget target has been set for this account.\n7-day avg = Average daily spend over the last 7 complete calendar days (weekends included). Projected EoM = Spend so far + (7-day avg × days left). Trend ↑↓ compares the last 7 days to the previous 7, but does not change the projection.`,
    }],
  });
  blocks.push({ type: 'divider' });
  return { text: `Budget Alert (${a.month}) – ${a.name}`, blocks };
}
