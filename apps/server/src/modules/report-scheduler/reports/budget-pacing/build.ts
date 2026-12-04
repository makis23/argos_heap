// apps/server/src/modules/report-scheduler/reports/budget-pacing/build.ts
//
// Budget pacing for one website: one post per Google Ads account on it (with its Bing account
// when that has a budget this month), the same accounts and figures the legacy daily job used.

import type { RowDataPacket } from 'mysql2/promise';
import { argosPool } from '../../../../config/database';
import { googleAdsCustomer } from '../../../../services/google-ads-api';
import { BingAdsApiService } from '../../../../services/microsoft-ads-api/bing-ads-service';
import { log } from '../../../../utils/log';
import type { BudgetPacingData, SlackReportBuilder, SlackReportMessage } from '@argos/types';
import { buildAccountMessage } from './message';
import { computePacing, daysInMonth, fetchStart, fromYMD, monthName, toYMD } from './pacing';

interface AccountRow {
  accountId: string;
  name: string;
  googleBudget: number;
  bingAdsId: string | null;
  bingBudget: number;
  bingEndDate: string | null;
}

async function readAccounts(websiteId: number, month: string): Promise<AccountRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ga.id AS account_id, c.name AS client_name, w.name AS website_name,
              amb_g.budget_amount AS budget, amb_m.budget_amount AS bing_budget,
              ba.id AS bing_ads_id, DATE_FORMAT(ba.end_date, '%Y-%m-%d') AS bing_end_date
         FROM google_accounts ga
         JOIN websites w ON ga.site_id = w.id
         JOIN clients c ON w.client_id = c.id
         LEFT JOIN bing_accounts ba ON ga.site_id = ba.site_id
         LEFT JOIN account_monthly_budgets amb_g
                ON ga.id = amb_g.account_id AND amb_g.channel = 'google' AND amb_g.month = ?
         LEFT JOIN account_monthly_budgets amb_m
                ON ba.id = amb_m.account_id AND amb_m.channel = 'microsoft' AND amb_m.month = ?
        WHERE ga.site_id = ? AND ga.id IS NOT NULL AND c.status = 'active'`,
      [month, month, websiteId]
    );
    const num = (v: unknown) => parseFloat(String(v ?? '0').replace(/,/g, '')) || 0;
    // A website with several Bing accounts returns one row per pair. Like the legacy job, keep
    // one row per Google account (the last), so each account still gets exactly one post.
    const byAccount = new Map<string, AccountRow>();
    for (const r of rows) {
      const accountId = String(r.account_id).replace(/-/g, '');
      byAccount.set(accountId, {
        accountId,
        name: String(r.website_name || r.client_name || ''),
        googleBudget: num(r.budget),
        bingAdsId: r.bing_ads_id ? String(r.bing_ads_id) : null,
        bingBudget: num(r.bing_budget),
        bingEndDate: r.bing_end_date ? String(r.bing_end_date) : null,
      });
    }
    return [...byAccount.values()];
  } finally {
    connection.release();
  }
}

async function googlePacing(accountId: string, end: Date): Promise<BudgetPacingData> {
  const rows = await googleAdsCustomer(accountId).query(`
    SELECT segments.date, metrics.cost_micros
    FROM customer
    WHERE segments.date BETWEEN '${toYMD(fetchStart(end))}' AND '${toYMD(end)}'`);
  const daily = new Map<string, number>();
  for (const row of rows) {
    const date = String(row.segments?.date);
    daily.set(date, (daily.get(date) ?? 0) + Number(row.metrics?.cost_micros ?? 0) / 1_000_000);
  }
  return computePacing(daily, end);
}

/** Splits one CSV row, honouring quoted fields. */
function parseCsvRow(row: string): string[] {
  const values: string[] = [];
  let current = '';
  let inQuotes = false;
  for (const char of row) {
    if (char === '"') inQuotes = !inQuotes;
    else if (char === ',' && !inQuotes) { values.push(current); current = ''; }
    else current += char;
  }
  values.push(current);
  return values;
}

/**
 * Like the legacy job, a Bing failure reads as no Bing spend rather than failing the post:
 * the Google figures are still worth sending.
 */
async function bingPacing(bingAdsId: string, end: Date): Promise<BudgetPacingData> {
  try {
    const result = await new BingAdsApiService().getCampaignPerformance(
      bingAdsId, toYMD(fetchStart(end)), toYMD(end));
    if (!result.success || !result.data) return computePacing(new Map(), end);

    const lines = String(result.data).split(/\r?\n/);
    const headerIndex = lines.findIndex((l) => l.trim().startsWith('"TimePeriod"'));
    if (headerIndex === -1) return computePacing(new Map(), end);

    const headers = lines[headerIndex]!.replace(/"/g, '').split(',');
    const dateIndex = headers.indexOf('TimePeriod');
    const spendIndex = headers.indexOf('Spend');
    const daily = new Map<string, number>();
    for (const line of lines.slice(headerIndex + 1)) {
      const trimmed = line.trim();
      if (trimmed === '' || trimmed.startsWith('"@') || trimmed.startsWith('©')) continue;
      const values = parseCsvRow(trimmed);
      if (values.length !== headers.length || dateIndex === -1 || spendIndex === -1) continue;
      const date = values[dateIndex];
      if (!date) continue;
      daily.set(date, (daily.get(date) ?? 0) + Number(values[spendIndex]?.replace(/,/g, '') || 0));
    }
    return computePacing(daily, end);
  } catch (error) {
    log.warn('ReportScheduler', `Bing pacing failed for ${bingAdsId}; reporting no Bing spend`, error);
    return computePacing(new Map(), end);
  }
}

export const buildBudgetPacing: SlackReportBuilder = async (websiteId, today) => {
  const todayDate = fromYMD(today);
  const end = new Date(todayDate);
  end.setDate(todayDate.getDate() - 1);
  const month = toYMD(new Date(todayDate.getFullYear(), todayDate.getMonth(), 1));

  const accounts = await readAccounts(websiteId, month);
  if (accounts.length === 0) return [];

  // Like the legacy job, one account that fails (e.g. no longer linked to the manager account)
  // does not hold back the website's other posts. Only when every account fails is the send a
  // failure, so it is retried.
  const messages: SlackReportMessage[] = [];
  let firstError: unknown = null;
  for (const account of accounts) {
    let google: BudgetPacingData;
    try {
      google = await googlePacing(account.accountId, end);
    } catch (error) {
      log.warn('ReportScheduler', `Budget pacing: Google account ${account.accountId} failed; skipping it`, error);
      firstError ??= error;
      continue;
    }
    // As before: Bing counts only with a budget this month, and only while the account has
    // not reached its end date.
    const bingActive = account.bingAdsId !== null && account.bingBudget > 0
      && (account.bingEndDate === null || account.bingEndDate > today);
    const bing = bingActive ? await bingPacing(account.bingAdsId!, end) : null;

    const message = buildAccountMessage({
      name: account.name,
      month: monthName(todayDate),
      daysLeft: daysInMonth(todayDate) - google.dayCount,
      google,
      googleBudget: account.googleBudget,
      bing,
      bingBudget: bingActive ? account.bingBudget : 0,
    });
    if (message) messages.push(message);
  }
  if (messages.length === 0 && firstError !== null) throw firstError;
  return messages;
};
