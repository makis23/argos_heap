// apps/client/src/modules/time/profiles/NewProfileModal.tsx
import { useState } from 'react';
import type { AssignableUser, TimeProfile } from '@argos/types';
import { Alert, Button, Checkbox, Combobox, DatePicker, FormField, Input, Modal } from '@/components/ui';
import type { DropdownOption } from '@/components/ui';
import { api } from '@/lib/api';
import { fromIsoDate, toIsoDate, userName } from './profileFormat';

const NO_USER = '__none__';

interface Props {
  users: AssignableUser[];
  linkedUserIds: Set<number>;
  onClose: () => void;
  onCreated: () => void;
}

export default function NewProfileModal({ users, linkedUserIds, onClose, onCreated }: Props) {
  const [userId, setUserId] = useState(NO_USER);
  const [displayName, setDisplayName] = useState('');
  const [timezone, setTimezone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York',
  );
  const [isPaidHourly, setIsPaidHourly] = useState(false);
  const [trackingStartDate, setTrackingStartDate] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const userOptions: DropdownOption[] = [
    { value: NO_USER, label: '— No linked user (departed staff) —' },
    ...users.map((u) => ({
      value: String(u.id),
      label: linkedUserIds.has(u.id) ? `${userName(u)} (already has a profile)` : userName(u),
      disabled: linkedUserIds.has(u.id),
    })),
  ];

  function selectUser(next: string) {
    setUserId(next);
    if (next === NO_USER || displayName.trim() !== '') return;
    const user = users.find((u) => String(u.id) === next);
    if (user) setDisplayName(userName(user));
  }

  async function create() {
    setError(null);
    if (displayName.trim() === '') {
      setError('Display name is required');
      return;
    }
    setCreating(true);
    try {
      await api.post<TimeProfile>('/time/admin/profiles', {
        userId: userId === NO_USER ? null : Number(userId),
        displayName: displayName.trim(),
        timezone,
        isPaidHourly,
        trackingStartDate,
      });
      onCreated();
    } catch (err) {
      // A 409 here means that user already has a profile.
      setError(err instanceof Error ? err.message : 'Create failed');
    } finally {
      setCreating(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="New profile"
      description="Benefits data and rates are added from the profile once it exists."
      size="md"
      closeOnOutsideClick={false}
      busy={creating}
      footer={(
        <>
          <Button variant="soft" onClick={onClose}>Cancel</Button>
          <Button onClick={() => { void create(); }} isLoading={creating}>Create profile</Button>
        </>
      )}
    >
      <div className="space-y-md-2">
        <FormField label="Argos user">
          {({ id }) => <Combobox id={id} options={userOptions} value={userId} onChange={selectUser} />}
        </FormField>
        <FormField label="Display name" required>
          {({ id }) => <Input id={id} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />}
        </FormField>
        <FormField label="Timezone (IANA)">
          {({ id }) => <Input id={id} value={timezone} onChange={(e) => setTimezone(e.target.value)} />}
        </FormField>
        <FormField label="Tracking start date" hint="Optional.">
          {({ id }) => (
            <DatePicker
              id={id}
              value={fromIsoDate(trackingStartDate)}
              onChange={(d) => setTrackingStartDate(d ? toIsoDate(d) : null)}
              placeholder="Not set"
            />
          )}
        </FormField>
        <Checkbox label="Paid hourly" checked={isPaidHourly} onChange={setIsPaidHourly} />
        {error && <Alert variant="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
