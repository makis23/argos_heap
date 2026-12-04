// apps/server/src/modules/report-scheduler/dispatch.ts
//
// Sends due Slack schedules. Run every 30 minutes by the report-schedules job, and once on
// demand by "Send now". Email schedules are not sent here yet.
//
// A send is claimed by writing its report_schedule_send row BEFORE any work, keyed by
// (schedule, Pacific date) through uq_schedule_week, so an overlapping or repeated run cannot
// post twice. A failed send stays due and is retried by later runs until midnight Pacific; a
// 'pending' row older than 25 minutes is a run that died and is taken over.

import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { KnownBlock } from '@slack/web-api';
import type { IsoWeekday, ReportSchedule, ReportScheduleSend, SlackReportKind } from '@argos/types';
import { argosPool } from '../../config/database';
import env from '../../config/env';
import { getSlackClient } from '../../services/slack-api/client';
import { readRoleHolders } from '../clients/website-roles/service';
import { log } from '../../utils/log';
import { getSchedule, getWebsiteSlackChannels, listSchedules } from './service';
import { SLACK_REPORT_BUILDERS } from './reports';

// Hardcoded here on purpose (CLAUDE.md Slack rules): outside production every post goes here.
const TEST_CHANNEL = 'C081R7ZJ00Z'; // #test-channel

const STALE_PENDING_MINUTES = 25;
const DELAY_BETWEEN_POSTS_MS = 1100; // Slack allows about one post per second per channel

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Now in Pacific time: the calendar date, ISO weekday and 'HH:MM'. */
export function pacificNow(now: Date = new Date()): { date: string; weekday: IsoWeekday; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short',
    }).formatToParts(now).map((p) => [p.type, p.value])
  );
  const weekdays: Record<string, IsoWeekday> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  // Some runtimes render midnight as hour "24".
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: weekdays[parts.weekday!]!,
    time: `${hour}:${parts.minute}`,
  };
}

/** Whether a Slack schedule should post at this Pacific moment (ignoring what was already sent). */
export function isDueToday(
  schedule: Pick<ReportSchedule, 'delivery' | 'isEnabled' | 'sendDays' | 'sendTime'>,
  now: { weekday: IsoWeekday; time: string },
): boolean {
  return schedule.delivery === 'slack'
    && schedule.isEnabled
    && !!schedule.sendDays?.includes(now.weekday)
    && !!schedule.sendTime
    && now.time >= schedule.sendTime;
}

/**
 * Claims the send for (schedule, date). Returns the send row id, or null when the date is
 * already done or another run holds it. `force` (Send now) also re-claims a sent date.
 */
async function claimSend(scheduleId: number, date: string, force: boolean): Promise<number | null> {
  const connection = await argosPool.getConnection();
  try {
    try {
      const [result] = await connection.execute<ResultSetHeader>(
        `INSERT INTO report_schedule_send (schedule_id, week_start, status) VALUES (?, ?, 'pending')`,
        [scheduleId, date]
      );
      return result.insertId;
    } catch (error: unknown) {
      if ((error as { code?: string })?.code !== 'ER_DUP_ENTRY') throw error;
    }
    // The age test runs in SQL so it never meets the mysql2 local-zone TIMESTAMP trap.
    const [result] = await connection.execute<ResultSetHeader>(
      `UPDATE report_schedule_send
          SET status = 'pending', recipient_count = 0, sent_count = 0, error = NULL,
              started_at = CURRENT_TIMESTAMP, completed_at = NULL
        WHERE schedule_id = ? AND week_start = ?
          AND (status = 'failed'
               OR (status = 'pending' AND started_at < CURRENT_TIMESTAMP - INTERVAL ${STALE_PENDING_MINUTES} MINUTE)
               ${force ? "OR status IN ('sent', 'partial')" : ''})`,
      [scheduleId, date]
    );
    if (result.affectedRows !== 1) return null;
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id FROM report_schedule_send WHERE schedule_id = ? AND week_start = ?`, [scheduleId, date]
    );
    return rows[0] ? Number(rows[0].id) : null;
  } finally {
    connection.release();
  }
}

async function finishSend(
  sendId: number,
  outcome: { status: 'sent' | 'partial' | 'failed'; total: number; sent: number; error: string | null },
): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.execute(
      `UPDATE report_schedule_send
          SET status = ?, recipient_count = ?, sent_count = ?, error = ?, completed_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
      [outcome.status, outcome.total, outcome.sent, outcome.error, sendId]
    );
  } finally {
    connection.release();
  }
}

/** The channel the schedule targets in production, or an error saying what is missing. */
async function resolveChannel(schedule: ReportSchedule): Promise<{ channel: string } | { error: string }> {
  if (schedule.slackTarget === 'custom') {
    return schedule.slackChannelId ? { channel: schedule.slackChannelId } : { error: 'No custom channel is set' };
  }
  const channels = await getWebsiteSlackChannels(schedule.websiteId);
  if (schedule.slackTarget === 'comms') {
    return channels.comms ? { channel: channels.comms }
      : { error: 'No client communications channel is set in Client Management' };
  }
  return channels.alerts ? { channel: channels.alerts }
    : { error: 'No alerts channel is set in Client Management' };
}

/** Every current holder of the schedule's tag roles, as Slack IDs and names. */
async function resolveTags(schedule: ReportSchedule): Promise<Array<{ slackId: string; name: string }>> {
  if (schedule.tagRoles.length === 0) return [];
  const holders = (await readRoleHolders(argosPool, schedule.websiteId)).get(schedule.websiteId) ?? {};
  const out: Array<{ slackId: string; name: string }> = [];
  for (const role of schedule.tagRoles) {
    for (const h of holders[role] ?? []) {
      if (h.slackId && !out.some((o) => o.slackId === h.slackId)) out.push({ slackId: h.slackId, name: h.name });
    }
  }
  return out;
}

/** Slack's error code, made actionable where the fix is known. */
function slackErrorMessage(error: unknown): string {
  const code = (error as { data?: { error?: string } })?.data?.error ?? errorText(error);
  if (code === 'not_in_channel' || code === 'channel_not_found') {
    return `Slack: ${code}. Invite the Argos bot to the channel.`;
  }
  return `Slack: ${code}`;
}

type SendOutcome = { status: 'sent' | 'partial' | 'failed'; total: number; sent: number; error: string | null };

/**
 * Only production records sends. Development shares the production database, so a send recorded
 * from a laptop would mark the client's real post for today as done and production would skip it.
 */
const isProduction = () => env.NODE_ENV === 'production';

/** Builds and posts one schedule's report for `date`. Never throws: a failure is the outcome. */
async function deliver(schedule: ReportSchedule, date: string): Promise<SendOutcome> {
  try {
    const target = await resolveChannel(schedule);
    if ('error' in target) return { status: 'failed', total: 0, sent: 0, error: target.error };

    const builder = SLACK_REPORT_BUILDERS[schedule.reportKind as SlackReportKind];
    if (!builder) {
      return { status: 'failed', total: 0, sent: 0, error: `Unknown report kind ${schedule.reportKind}` };
    }
    const messages = await builder(schedule.websiteId, date);
    if (messages.length === 0) return { status: 'sent', total: 0, sent: 0, error: null };

    const tags = await resolveTags(schedule);
    const production = isProduction();
    const channel = production ? target.channel : TEST_CHANNEL;
    // Outside production nobody is pinged: the tags and real channel are named as plain text.
    const extraBlocks: unknown[] = production
      ? (tags.length ? [{ type: 'context', elements: [{ type: 'mrkdwn', text: tags.map((t) => `<@${t.slackId}>`).join(' ') }] }] : [])
      : [{
        type: 'context',
        elements: [{
          type: 'mrkdwn',
          text: `Test post. Production would post to <#${target.channel}>`
            + (tags.length ? ` and tag ${tags.map((t) => t.name).join(', ')}` : '') + '.',
        }],
      }];

    let sent = 0;
    let lastError: string | null = null;
    for (const message of messages) {
      try {
        if (sent > 0) await sleep(DELAY_BETWEEN_POSTS_MS);
        await getSlackClient().chat.postMessage({
          channel,
          text: message.text,
          blocks: [...message.blocks, ...extraBlocks] as KnownBlock[],
        });
        sent++;
      } catch (error: unknown) {
        lastError = slackErrorMessage(error);
        log.error('ReportScheduler', `Slack post failed for schedule ${schedule.id}`, lastError);
      }
    }
    const status = sent === messages.length ? 'sent' : sent === 0 ? 'failed' : 'partial';
    return { status, total: messages.length, sent, error: lastError };
  } catch (error: unknown) {
    log.error('ReportScheduler', `Schedule ${schedule.id} failed`, errorText(error));
    return { status: 'failed', total: 0, sent: 0, error: errorText(error) };
  }
}

/** Builds and posts one schedule's report for `date`, on a send row already claimed. */
async function runClaimed(schedule: ReportSchedule, sendId: number, date: string): Promise<void> {
  await finishSend(sendId, await deliver(schedule, date));
}

/**
 * The job: every enabled Slack schedule due now and not yet sent today. Outside production it
 * only counts what is due: it neither claims nor posts.
 */
export async function dispatchDueSlackSchedules(): Promise<{ due: number; claimed: number }> {
  const now = pacificNow();
  const due = (await listSchedules()).filter((s) => isDueToday(s, now));
  if (!isProduction()) return { due: due.length, claimed: 0 };
  let claimed = 0;
  // One at a time: Slack's per-channel rate limit and the ad platforms' quotas both prefer it.
  for (const schedule of due) {
    const sendId = await claimSend(schedule.id, now.date, false);
    if (sendId === null) continue;
    claimed++;
    await runClaimed(schedule, sendId, now.date);
  }
  return { due: due.length, claimed };
}

/**
 * Sends one Slack schedule now, for today's Pacific date, whatever its days, time or enabled
 * flag. Re-sends a date already sent. Refuses only while another send for today is running.
 * Outside production it posts to #test-channel and records nothing.
 */
export async function sendNow(scheduleId: number): Promise<
  | { outcome: 'not-found' | 'not-slack' | 'busy' }
  | { outcome: 'test-failed'; error: string }
  | { outcome: 'done'; send: ReportScheduleSend | null }
> {
  const schedule = await getSchedule(scheduleId);
  if (!schedule) return { outcome: 'not-found' };
  if (schedule.delivery !== 'slack') return { outcome: 'not-slack' };
  const { date } = pacificNow();
  if (!isProduction()) {
    // Nothing is recorded, so a failure has nowhere to show but the response.
    const result = await deliver(schedule, date);
    if (result.status !== 'sent') return { outcome: 'test-failed', error: result.error ?? `Test send ${result.status}` };
    return { outcome: 'done', send: null };
  }
  const sendId = await claimSend(schedule.id, date, true);
  if (sendId === null) return { outcome: 'busy' };
  await runClaimed(schedule, sendId, date);
  return { outcome: 'done', send: (await getSchedule(scheduleId))?.lastSend ?? null };
}
