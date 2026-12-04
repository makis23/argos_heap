// packages/types/src/report-scheduler/index.ts

import type { WebsiteRole } from '../clients/website-roles';

/**
 * Which report a schedule delivers. The weekly recap goes by email; every other kind is a
 * Slack report built per website (see SLACK_REPORT_KINDS).
 */
export type ReportKind = 'weekly-recap' | 'budget-pacing';

/** The report kinds that post to Slack, in the order the manager page offers them. */
export const SLACK_REPORT_KINDS = [
  { kind: 'budget-pacing', label: 'Budget pacing (month to date)' },
] as const;
export type SlackReportKind = (typeof SLACK_REPORT_KINDS)[number]['kind'];

export type ReportDelivery = 'email' | 'slack';

/**
 * Where a Slack schedule posts: the website's alerts or comms channel as set in Client
 * Management (looked up at send time, so a channel change there follows automatically), or a
 * channel ID stored on the schedule.
 */
export type SlackTarget = 'alerts' | 'comms' | 'custom';

/** The roles a Slack schedule can tag, with the label the manager page shows. */
export const SLACK_TAG_ROLES: ReadonlyArray<{ role: WebsiteRole; label: string }> = [
  { role: 'CSM', label: 'CSM' },
  { role: 'SEM_ANALYST', label: 'SEM Analyst' },
  { role: 'SEM_SPECIALIST', label: 'SEM Specialist' },
  { role: 'SEO_ANALYST', label: 'SEO Analyst' },
  { role: 'SEO_SPECIALIST', label: 'SEO Specialist' },
];

/**
 * When scheduled EMAIL reports go out, Pacific time, for every email schedule. Slack schedules
 * carry their own send time instead.
 *
 * Deliberately not per-schedule configuration. The dispatcher retries by simply remaining
 * due across the day's later half-hourly runs, so a late hour would silently give that
 * client almost no retry windows. Fixed early, every schedule gets roughly 36 of them.
 */
export const SEND_TIME_PACIFIC = '06:00';

/** ISO weekdays: 1 = Monday ... 7 = Sunday. Matches the `send_day` column. */
export const ISO_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export type IsoWeekday = (typeof ISO_WEEKDAYS)[number];

const ISO_WEEKDAY_NAMES: Record<IsoWeekday, string> = {
  1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday',
  5: 'Friday', 6: 'Saturday', 7: 'Sunday',
};

export function isoWeekdayName(day: IsoWeekday): string {
  return ISO_WEEKDAY_NAMES[day];
}

export type ReportScheduleSendStatus = 'pending' | 'sent' | 'partial' | 'failed';

/** One recorded attempt to deliver a schedule's report for one period. */
export interface ReportScheduleSend {
  id: number;
  scheduleId: number;
  /**
   * 'YYYY-MM-DD'. Email: the Sunday of the week the report covers. Slack: the Pacific date the
   * report was sent for. Stored in the week_start column.
   */
  periodDate: string;
  status: ReportScheduleSendStatus;
  recipientCount: number;
  sentCount: number;
  error: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface ReportSchedule {
  id: number;
  websiteId: number;
  websiteName: string;          // resolved on read; not stored
  clientName: string;           // resolved on read; not stored
  name: string;
  reportKind: ReportKind;
  /**
   * A RecapComposition, stored verbatim and replayed months later. Typed as unknown here
   * rather than importing RecapComposition, so the scheduler stays independent of any one
   * report kind; the recap module narrows it when it builds.
   */
  composition: unknown;
  delivery: ReportDelivery;
  /** Email schedules only; null for Slack. */
  sendDay: IsoWeekday | null;
  /** Email schedules only; empty for Slack. */
  recipients: string[];
  /** Slack schedules only (null for email): the Pacific weekdays it posts on. */
  sendDays: IsoWeekday[] | null;
  /** Slack schedules only (null for email): 'HH:MM' Pacific, on the hour or half hour. */
  sendTime: string | null;
  slackTarget: SlackTarget | null;
  /** Set only when slackTarget is 'custom'. */
  slackChannelId: string | null;
  /** Slack schedules only: every current holder of these roles is tagged. */
  tagRoles: WebsiteRole[];
  isEnabled: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** The most recent send attempt, or null when it has never run. */
  lastSend: ReportScheduleSend | null;
}

export interface CreateScheduleRequest {
  websiteId: number;
  name: string;
  composition: unknown;
  sendDay: IsoWeekday;
  recipients: string[];
  isEnabled?: boolean;          // defaults false; a new schedule never sends until enabled
}

export interface CreateSlackScheduleRequest {
  websiteId: number;
  name: string;
  reportKind: SlackReportKind;
  sendDays: IsoWeekday[];
  sendTime: string;
  slackTarget: SlackTarget;
  /** Required when slackTarget is 'custom'; ignored otherwise. */
  slackChannelId?: string | null;
  tagRoles: WebsiteRole[];
  isEnabled?: boolean;          // defaults false
}

/**
 * Every field optional: the manager page patches one thing at a time. slackTarget and
 * slackChannelId travel together: a custom target needs its channel in the same request.
 */
export type UpdateScheduleRequest = Partial<Omit<CreateScheduleRequest, 'websiteId'>>
  & Partial<Pick<CreateSlackScheduleRequest,
    'sendDays' | 'sendTime' | 'slackTarget' | 'slackChannelId' | 'tagRoles'>>;

/** One Slack post a report builds: fallback text for notifications, plus Block Kit blocks. */
export interface SlackReportMessage {
  text: string;
  blocks: unknown[];
}

/**
 * Builds a Slack report for one website. `today` is the Pacific date 'YYYY-MM-DD' the report is
 * sent for. An empty array means nothing to report today, which is not a failure. Throwing is a
 * failure: the send is recorded as failed and retried on the next run.
 */
export type SlackReportBuilder = (websiteId: number, today: string) => Promise<SlackReportMessage[]>;

/** One ad platform's month-to-date pacing, as the budget pacing report computes it. */
export interface BudgetPacingData {
  MTDCost: number;
  /** Average daily spend over the last 7 complete days ($0-filled). */
  recentPace: number;
  /** Average daily spend over the 7 days before that. */
  priorPace: number;
  /** recentPace / priorPace - 1; null when the prior week is about $0. */
  trendPct: number | null;
  /** Days elapsed this month, the 1st to yesterday. */
  dayCount: number;
}

/** A website's Client Management channels, for the manager page to show what a target means. */
export interface WebsiteSlackChannels {
  alerts: string | null;
  comms: string | null;
}

// Moved from apps/server/src/modules/report-scheduler/service.ts

export type UpdateScheduleOutcome = 'no-fields' | 'not-found' | 'updated';
