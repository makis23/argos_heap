// apps/client/src/modules/sem/report-schedules/components/SlackScheduleDialog.tsx
import React, { useEffect, useState } from 'react';
import {
  ISO_WEEKDAYS, IsoWeekday, ReportSchedule, SLACK_REPORT_KINDS, SLACK_TAG_ROLES, SlackReportKind,
  SlackTarget, WebsiteRole, WebsiteSlackChannels, isoWeekdayName,
} from '@argos/types';
import {
  Alert, Button, Checkbox, Dropdown, FormField, Input, Modal, MultiSelect, RadioGroup, Toggle,
} from '@/components/ui';
import { ClientWebsiteSelector } from '@/modules/shared/ClientWebsiteSelector';
import { createSlackScheduleApi, fetchWebsiteChannels, updateScheduleApi } from '../lib/api';

interface Props {
  /** The schedule to edit, or null to create one. */
  schedule: ReportSchedule | null;
  onClose: () => void;
  onSaved: (saved: ReportSchedule) => void;
}

/** Every half hour of the day, as the dispatcher runs every 30 minutes. */
const TIME_OPTIONS = Array.from({ length: 48 }, (_, i) => {
  const h = Math.floor(i / 2);
  const value = `${String(h).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;
  const label = `${h % 12 === 0 ? 12 : h % 12}:${i % 2 ? '30' : '00'} ${h < 12 ? 'AM' : 'PM'}`;
  return { value, label };
});

/**
 * Creates or edits a Slack schedule: which report, which days and time, which channel, and
 * which Client Management roles it tags. The website is fixed once the schedule exists.
 */
const SlackScheduleDialog: React.FC<Props> = ({ schedule, onClose, onSaved }) => {
  const [websiteId, setWebsiteId] = useState<number | null>(schedule?.websiteId ?? null);
  const [pairValue, setPairValue] = useState('');
  const [name, setName] = useState(schedule?.name ?? 'Budget pacing');
  const [reportKind, setReportKind] = useState<SlackReportKind>(
    (schedule?.reportKind as SlackReportKind | undefined) ?? SLACK_REPORT_KINDS[0].kind
  );
  const [sendDays, setSendDays] = useState<IsoWeekday[]>(schedule?.sendDays ?? [...ISO_WEEKDAYS]);
  const [sendTime, setSendTime] = useState(schedule?.sendTime ?? '09:30');
  // Comms by default: it is where the legacy budget post went (the website's COS webhook channel).
  const [slackTarget, setSlackTarget] = useState<SlackTarget>(schedule?.slackTarget ?? 'comms');
  const [customChannel, setCustomChannel] = useState(schedule?.slackChannelId ?? '');
  const [tagRoles, setTagRoles] = useState<WebsiteRole[]>(schedule?.tagRoles ?? []);
  const [isEnabled, setIsEnabled] = useState(false);
  const [channels, setChannels] = useState<WebsiteSlackChannels | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (websiteId === null) { setChannels(null); return undefined; }
    const controller = new AbortController();
    fetchWebsiteChannels(websiteId, controller.signal)
      .then(setChannels)
      .catch(() => { if (!controller.signal.aborted) setChannels(null); });
    return () => controller.abort();
  }, [websiteId]);

  const channelHint = (id: string | null | undefined) =>
    websiteId === null ? 'Pick a website first' : id ? `Channel ${id}` : 'Not set in Client Management';

  const targetOptions = [
    { value: 'alerts', label: 'Alerts channel', description: channelHint(channels?.alerts) },
    { value: 'comms', label: 'Client communications channel', description: channelHint(channels?.comms) },
    { value: 'custom', label: 'Custom channel', description: 'A channel ID. Invite the Argos bot to it first.' },
  ];

  const toggleDay = (day: IsoWeekday, on: boolean) =>
    setSendDays((days) => (on ? [...days, day] : days.filter((d) => d !== day)).sort((a, b) => a - b));

  const save = async () => {
    if (websiteId === null) { setError('Pick a website'); return; }
    setIsSaving(true);
    setError(null);
    const fields = {
      name,
      sendDays,
      sendTime,
      slackTarget,
      slackChannelId: slackTarget === 'custom' ? customChannel.trim() : null,
      tagRoles,
    };
    try {
      onSaved(schedule
        ? await updateScheduleApi(schedule.id, fields)
        : await createSlackScheduleApi({ ...fields, websiteId, reportKind, isEnabled }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save the schedule');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={isSaving}
      size="md"
      title={schedule ? 'Edit Slack report' : 'New Slack report'}
      description={schedule ? `${schedule.clientName} — ${schedule.websiteName}` : 'Posts to a client Slack channel on a schedule.'}
      footer={
        <>
          <Button variant="soft" onClick={onClose} disabled={isSaving}>Cancel</Button>
          <Button onClick={save} isLoading={isSaving}>{schedule ? 'Save changes' : 'Create'}</Button>
        </>
      }
    >
      <div className="space-y-md-2">
        {!schedule && (
          <FormField label="Website">
            <ClientWebsiteSelector
              value={pairValue}
              onChange={(next) => {
                if (next.all) return;
                setPairValue(`${next.pair.clientId}:${next.pair.websiteId}`);
                setWebsiteId(Number(next.pair.websiteId));
              }}
            />
          </FormField>
        )}

        <FormField label="Name" htmlFor="slack-schedule-name">
          <Input id="slack-schedule-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </FormField>

        {!schedule && (
          <FormField label="Report">
            <Dropdown
              options={SLACK_REPORT_KINDS.map((k) => ({ value: k.kind, label: k.label }))}
              value={reportKind}
              onChange={(v) => setReportKind(v as SlackReportKind)}
            />
          </FormField>
        )}

        <FormField label="Days">
          <div className="flex flex-wrap gap-md">
            {ISO_WEEKDAYS.map((d) => (
              <Checkbox
                key={d}
                label={isoWeekdayName(d).slice(0, 3)}
                checked={sendDays.includes(d)}
                onChange={(on) => toggleDay(d, on)}
              />
            ))}
          </div>
        </FormField>

        <FormField label="Time (Pacific)" hint="A failed post is retried every 30 minutes until midnight.">
          <Dropdown options={TIME_OPTIONS} value={sendTime} onChange={setSendTime} />
        </FormField>

        <FormField label="Channel">
          <RadioGroup
            options={targetOptions}
            value={slackTarget}
            onChange={(v) => setSlackTarget(v as SlackTarget)}
          />
        </FormField>
        {slackTarget === 'custom' && (
          <FormField label="Channel ID" htmlFor="slack-schedule-channel" hint="In Slack: channel details, then the ID at the bottom.">
            <Input
              id="slack-schedule-channel"
              placeholder="C081R7ZJ00Z"
              value={customChannel}
              onChange={(e) => setCustomChannel(e.target.value)}
            />
          </FormField>
        )}

        <FormField label="Tag" hint="Everyone currently holding these roles on the website.">
          <MultiSelect
            options={SLACK_TAG_ROLES.map((r) => ({ value: r.role, label: r.label }))}
            value={tagRoles}
            onChange={(v) => setTagRoles(v as WebsiteRole[])}
            placeholder="No one"
          />
        </FormField>

        {!schedule && (
          <Toggle enabled={isEnabled} onChange={setIsEnabled} label="Enabled" description="Off: it posts only when you use Send now." />
        )}

        {error && <Alert variant="error">{error}</Alert>}
      </div>
    </Modal>
  );
};

export default SlackScheduleDialog;
