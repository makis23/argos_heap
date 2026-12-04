// apps/client/src/modules/sem/report-schedules/components/ScheduleRow.tsx
import React from 'react';
import { Send } from 'lucide-react';
import {
  IsoWeekday, ReportSchedule, ReportScheduleSendStatus, SEND_TIME_PACIFIC, SLACK_TAG_ROLES,
  isoWeekdayName,
} from '@argos/types';
import { Button } from '@/components/ui';

interface Props {
  schedule: ReportSchedule;
  busy: boolean;
  onEdit: (schedule: ReportSchedule) => void;
  onToggleEnabled: (schedule: ReportSchedule) => void;
  onDelete: (schedule: ReportSchedule) => void;
  onSendNow: (schedule: ReportSchedule) => void;
}

/** "Every day", "Weekdays", or the short day names. */
function daysLabel(days: IsoWeekday[]): string {
  if (days.length === 7) return 'Every day';
  if (days.join() === '1,2,3,4,5') return 'Weekdays';
  return days.map((d) => isoWeekdayName(d).slice(0, 3)).join(', ');
}

const TARGET_LABEL = { alerts: 'Alerts channel', comms: 'Comms channel', custom: 'Custom channel' };

/** A Slack schedule's sends, channel and last-send cells, in place of the email ones. */
const SlackCells: React.FC<{ schedule: ReportSchedule }> = ({ schedule }) => {
  const last = schedule.lastSend;
  const roles = SLACK_TAG_ROLES.filter((r) => schedule.tagRoles.includes(r.role)).map((r) => r.label);
  return (
    <>
      <td className="py-2 pr-4 text-body-sm text-text-primary">
        {daysLabel(schedule.sendDays ?? [])} at {schedule.sendTime} PT
      </td>
      <td className="py-2 pr-4 text-body-sm text-text-primary">
        {TARGET_LABEL[schedule.slackTarget ?? 'alerts']}
        {schedule.slackTarget === 'custom' && ` ${schedule.slackChannelId}`}
        <div className="text-body-xs text-text-subtitle">
          {roles.length ? `Tags ${roles.join(', ')}` : 'No tags'}
        </div>
      </td>
      <td className="py-2 pr-4 text-body-sm">
        {last ? (
          <>
            <span className={STATUS_STYLE[last.status]}>
              {last.status} — {last.periodDate}{' '}
              {last.status === 'sent' && last.recipientCount === 0
                ? '(nothing to report)'
                : `(${last.sentCount}/${last.recipientCount} posts)`}
            </span>
            {last.error && <div className="text-body-xs text-text-error-strong">{last.error}</div>}
          </>
        ) : (
          <span className="text-text-subtitle">Never run</span>
        )}
      </td>
    </>
  );
};

const STATUS_STYLE: Record<ReportScheduleSendStatus, string> = {
  sent: 'text-green-700 dark:text-green-400',
  partial: 'text-amber-700 dark:text-amber-400',
  failed: 'text-red-700 dark:text-red-400',
  pending: 'text-text-subtitle dark:text-text-subtitle-dark',
};

const ScheduleRow: React.FC<Props> = ({
  schedule, busy, onEdit, onToggleEnabled, onDelete, onSendNow,
}) => {
  const last = schedule.lastSend;
  return (
    <tr className="border-b border-border dark:border-border-dark">
      <td className="py-2 pr-4">
        <div className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          {schedule.name}
        </div>
        <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          {schedule.clientName} — {schedule.websiteName}
        </div>
      </td>
      {schedule.delivery === 'slack' ? <SlackCells schedule={schedule} /> : (<>
      <td className="py-2 pr-4 text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
        {schedule.sendDay !== null && isoWeekdayName(schedule.sendDay)} from {SEND_TIME_PACIFIC} PT
        {schedule.sendDay === 7 && (
          <div className="text-body-sm text-amber-700 dark:text-amber-400 font-inter">
            A Sunday send reports a week that closed hours earlier, while the platforms’
            final-day figures are often still settling. Monday or later is safer.
          </div>
        )}
      </td>
      <td className="py-2 pr-4 text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
        {schedule.recipients.length}
      </td>
      <td className="py-2 pr-4 text-body-sm font-inter">
        {last ? (
          <span className={STATUS_STYLE[last.status]}>
            {last.status} — week of {last.periodDate} ({last.sentCount}/{last.recipientCount})
          </span>
        ) : (
          <span className="text-text-subtitle dark:text-text-subtitle-dark">Never run</span>
        )}
      </td>
      </>)}
      <td className="py-2 text-right whitespace-nowrap">
        {schedule.delivery === 'slack' && (
          <Button
            variant="secondary"
            size="sm"
            className="mr-2"
            leftIcon={<Send className="w-4 h-4" strokeWidth={1.3} />}
            onClick={() => onSendNow(schedule)}
            disabled={busy}
          >
            Send now
          </Button>
        )}
        <button
          type="button"
          onClick={() => onEdit(schedule)}
          disabled={busy}
          className="px-3 py-1 rounded-md text-body-sm font-inter disabled:opacity-50 border border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark"
        >
          Edit
        </button>
        <button
          type="button"
          onClick={() => onToggleEnabled(schedule)}
          disabled={busy}
          className="ml-2 px-3 py-1 rounded-md text-body-sm font-inter disabled:opacity-50 border border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark"
        >
          {schedule.isEnabled ? 'Disable' : 'Enable'}
        </button>
        <button
          type="button"
          onClick={() => onDelete(schedule)}
          disabled={busy}
          className="ml-2 px-3 py-1 rounded-md text-body-sm font-inter disabled:opacity-50 border border-red-400 dark:border-red-700 text-red-700 dark:text-red-400"
        >
          Delete
        </button>
      </td>
    </tr>
  );
};

export default ScheduleRow;
