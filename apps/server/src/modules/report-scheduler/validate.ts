// apps/server/src/modules/report-scheduler/validate.ts
import {
  IsoWeekday, RecapComposition, SLACK_REPORT_KINDS, SLACK_TAG_ROLES, SlackReportKind, SlackTarget,
  WebsiteRole,
} from '@argos/types';
import { SECTION_REGISTRY } from '../sem/weekly-recap/services/sections/registry';
import { validateComposition } from '../sem/weekly-recap/services/validateComposition';

/**
 * Practical rather than RFC-complete. The purpose is to catch an operator's typo at save
 * time instead of months later inside a job, not to adjudicate exotic addresses.
 */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateName(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('name is required');
  }
  const trimmed = value.trim();
  if (trimmed.length > 120) {
    throw new Error('name must be 120 characters or fewer');
  }
  return trimmed;
}

export function validateSendDay(value: unknown): IsoWeekday {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 7) {
    throw new Error('sendDay must be an ISO weekday, 1 (Monday) to 7 (Sunday)');
  }
  return value as IsoWeekday;
}

export function validateRecipients(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new Error('recipients must be an array of email addresses');
  }
  const out: string[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string' || !EMAIL.test(raw.trim())) {
      throw new Error(`recipients contains an invalid email address: ${JSON.stringify(raw)}`);
    }
    const trimmed = raw.trim();
    // De-duplicated so a copy-pasted list cannot email the same person twice.
    if (!out.includes(trimmed)) out.push(trimmed);
  }
  if (out.length === 0) {
    throw new Error('at least one recipient is required');
  }
  return out;
}

export function validateSlackReportKind(value: unknown): SlackReportKind {
  const match = SLACK_REPORT_KINDS.find((k) => k.kind === value);
  if (!match) throw new Error(`reportKind must be one of: ${SLACK_REPORT_KINDS.map((k) => k.kind).join(', ')}`);
  return match.kind;
}

/** At least one day, each an ISO weekday, de-duplicated and sorted. */
export function validateSendDays(value: unknown): IsoWeekday[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('sendDays must list at least one weekday');
  }
  const days = new Set<IsoWeekday>();
  for (const d of value) days.add(validateSendDay(d));
  return [...days].sort((a, b) => a - b);
}

/**
 * 'HH:MM' on the hour or half hour. The dispatcher runs every 30 minutes, so any other minute
 * would only post at the next half hour anyway.
 */
export function validateSendTime(value: unknown): string {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):(00|30)$/.test(value)) {
    throw new Error('sendTime must be HH:MM on the hour or half hour, e.g. 09:30');
  }
  return value;
}

export function validateSlackTarget(value: unknown): SlackTarget {
  if (value !== 'alerts' && value !== 'comms' && value !== 'custom') {
    throw new Error("slackTarget must be 'alerts', 'comms' or 'custom'");
  }
  return value;
}

/**
 * A custom target needs a channel ID (public C…, private G…); the other targets store none,
 * because their channel is read from Client Management at send time.
 */
export function validateSlackChannel(target: SlackTarget, channelId: unknown): string | null {
  if (target !== 'custom') return null;
  const id = typeof channelId === 'string' ? channelId.trim() : '';
  if (!/^[CG][A-Z0-9]{8,}$/.test(id)) {
    throw new Error('a custom channel needs a Slack channel ID, e.g. C081R7ZJ00Z');
  }
  return id;
}

export function validateTagRoles(value: unknown): WebsiteRole[] {
  if (!Array.isArray(value)) throw new Error('tagRoles must be an array');
  const known = SLACK_TAG_ROLES.map((r) => r.role);
  const out: WebsiteRole[] = [];
  for (const role of value) {
    if (!known.includes(role)) throw new Error(`tagRoles contains an unknown role: ${JSON.stringify(role)}`);
    if (!out.includes(role)) out.push(role);
  }
  return out;
}

/**
 * The composition rules for a SCHEDULED report, which are stricter than for one built on
 * screen: a section whose registry entry says it is not schedulable is refused here even
 * though the builder will happily render it.
 *
 * Enforced server-side rather than only in the dialog, so a direct POST cannot schedule a
 * narrative that nobody will read before a client does.
 */
export function validateScheduleComposition(value: unknown): RecapComposition {
  const composition = validateComposition(value);
  const unschedulable = composition.sections
    .map((s) => s.id)
    .filter((id) => !SECTION_REGISTRY[id].schedulable);
  if (unschedulable.length > 0) {
    throw new Error(
      `these sections cannot be scheduled: ${unschedulable.join(', ')}. They need a person ` +
      'to review their output before it reaches a client.'
    );
  }
  return composition;
}
