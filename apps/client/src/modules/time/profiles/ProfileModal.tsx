// apps/client/src/modules/time/profiles/ProfileModal.tsx
import { useState } from 'react';
import {
  BENEFIT_PAYMENT_RAILS,
  BENEFIT_PAYMENT_RAIL_LABELS,
  COUNTRIES_REQUIRING_REGION,
  COUNTRY_SUBDIVISIONS,
  ISO_COUNTRIES,
} from '@argos/types';
import type {
  AssignableUser,
  BenefitCoachOption,
  BenefitMemberContext,
  BenefitMemberContextRow,
  BenefitPaymentRail,
  TimeProfile,
} from '@argos/types';
import {
  Alert, Button, Checkbox, Combobox, DatePicker, Dropdown, FormField, Input, Modal,
  Tabs, TabsContent, TabsList, TabsTrigger,
} from '@/components/ui';
import type { DropdownOption } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import RateHistory from './RateHistory';
import { fromIsoDate, toIsoDate, userName } from './profileFormat';

/** "Not set" sentinel for the pickers; never sent to the server. */
const NOT_SET = '__none__';

const COUNTRY_OPTIONS: DropdownOption[] = [
  { value: NOT_SET, label: '— not set —' },
  ...Object.entries(ISO_COUNTRIES)
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([code, name]) => ({ value: code, label: name })),
];

const RAIL_OPTIONS: DropdownOption[] = [
  { value: NOT_SET, label: '— not set —' },
  ...BENEFIT_PAYMENT_RAILS.map((rail) => ({ value: rail, label: BENEFIT_PAYMENT_RAIL_LABELS[rail] })),
];

function subdivisionOptions(country: string | null): DropdownOption[] {
  const map = country === null ? undefined : COUNTRY_SUBDIVISIONS[country];
  if (map === undefined) return [];
  return Object.entries(map)
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([code, name]) => ({ value: code, label: name }));
}

const orNull = (value: string) => (value === NOT_SET ? null : value);

interface Props {
  profile: TimeProfile;
  /** Null when the benefits record could not be loaded; the Benefits tab then says so. */
  benefits: BenefitMemberContextRow | null;
  users: AssignableUser[];
  linkedUserIds: Set<number>;
  coaches: BenefitCoachOption[];
  onClose: () => void;
  /** Something was saved; the screen reloads both sides of the record. */
  onChanged: () => void;
}

/** One team member's full record: profile, benefits data and rate history, each saved on its own. */
export default function ProfileModal({ profile, benefits, users, linkedUserIds, coaches, onClose, onChanged }: Props) {
  const [tab, setTab] = useState('profile');

  return (
    <Modal open onClose={onClose} title={profile.displayName} size="lg" closeOnOutsideClick={false}>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="benefits">Benefits</TabsTrigger>
          <TabsTrigger value="rates">Rates</TabsTrigger>
        </TabsList>
        {/* forceMount keeps an unsaved draft when switching tabs. */}
        <TabsContent value="profile" forceMount hidden={tab !== 'profile'}>
          <ProfileTab profile={profile} users={users} linkedUserIds={linkedUserIds} onSaved={onChanged} />
        </TabsContent>
        <TabsContent value="benefits" forceMount hidden={tab !== 'benefits'}>
          {benefits === null ? (
            <Alert variant="error">The benefits record could not be loaded.</Alert>
          ) : (
            <BenefitsTab row={benefits} coaches={coaches} onSaved={onChanged} />
          )}
        </TabsContent>
        <TabsContent value="rates">
          <RateHistory profileId={profile.id} onChanged={onChanged} />
        </TabsContent>
      </Tabs>
    </Modal>
  );
}

function ProfileTab({ profile, users, linkedUserIds, onSaved }: {
  profile: TimeProfile;
  users: AssignableUser[];
  linkedUserIds: Set<number>;
  onSaved: () => void;
}) {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [timezone, setTimezone] = useState(profile.timezone);
  const [isPaidHourly, setIsPaidHourly] = useState(profile.isPaidHourly);
  const [isActive, setIsActive] = useState(profile.isActive);
  const [trackingStartDate, setTrackingStartDate] = useState(profile.trackingStartDate);
  // Only ever offered for an UNLINKED profile, and only ever sent when the
  // admin actually picks someone. The server refuses a second `userId` on an
  // already-linked profile, so sending the current value back unchanged on
  // every unrelated edit would turn every save into a 409.
  const [userId, setUserId] = useState(NOT_SET);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const canLinkUser = profile.userId === null;

  const linkedUser = users.find((u) => u.id === profile.userId);
  const userOptions: DropdownOption[] = [
    { value: NOT_SET, label: '— No linked user —' },
    ...users.map((u) => ({
      value: String(u.id),
      label: linkedUserIds.has(u.id) ? `${userName(u)} (already has a profile)` : userName(u),
      disabled: linkedUserIds.has(u.id),
    })),
  ];

  async function save() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await api.patch<TimeProfile>(`/time/admin/profiles/${profile.id}`, {
        ...(canLinkUser && userId !== NOT_SET ? { userId: Number(userId) } : {}),
        displayName,
        timezone,
        isPaidHourly,
        isActive,
        trackingStartDate,
      });
      setSaved(true);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-md-2">
      <div className="grid grid-cols-1 gap-md-2 sm:grid-cols-2">
        <FormField
          label="Argos user"
          hint={canLinkUser ? undefined : 'A linked account cannot be changed: it would move this person’s history.'}
        >
          {({ id }) => (canLinkUser ? (
            <Combobox id={id} options={userOptions} value={userId} onChange={setUserId} />
          ) : (
            <Input id={id} value={linkedUser ? userName(linkedUser) : `User #${profile.userId}`} disabled />
          ))}
        </FormField>
        <FormField label="Display name">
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
      </div>
      <div className="flex flex-wrap gap-xl">
        <Checkbox label="Paid hourly" checked={isPaidHourly} onChange={setIsPaidHourly} />
        <Checkbox
          label="Active"
          description="Clear to retire someone who has left."
          checked={isActive}
          onChange={setIsActive}
        />
      </div>
      {error && <Alert variant="error">{error}</Alert>}
      {saved && !error && <Alert variant="success">Profile saved.</Alert>}
      <div className="flex justify-end">
        <Button onClick={() => { void save(); }} isLoading={saving}>Save profile</Button>
      </div>
    </div>
  );
}

/**
 * Benefits master data (MD-02, MD-04, MD-05, MD-08).
 *
 * NOTHING HERE IS FREE TEXT. Every control picks from a controlled vocabulary
 * shared with the server through `@argos/types`, and the server validates
 * anyway. The stakes are concrete for the jurisdiction: PC-09 matches accrual
 * floors on country and region EXACTLY, so a mistyped code would silently deny
 * someone a statutory minimum rate.
 */
function BenefitsTab({ row, coaches, onSaved }: {
  row: BenefitMemberContextRow;
  coaches: BenefitCoachOption[];
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<BenefitMemberContext>({
    originalStartDate: row.originalStartDate,
    workCountry: row.workCountry,
    workRegion: row.workRegion,
    paymentRail: row.paymentRail,
    coachProfileId: row.coachProfileId,
  });
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const regions = subdivisionOptions(draft.workCountry);
  const regionRequired = draft.workCountry !== null
    && (COUNTRIES_REQUIRING_REGION as readonly string[]).includes(draft.workCountry);
  // Active profiles only, and never the person themselves — the database
  // enforces the second with chk_tp_coach_not_self.
  const coachOptions: DropdownOption[] = [
    { value: NOT_SET, label: '— not set —' },
    ...coaches
      .filter((coach) => coach.profileId !== row.profileId)
      .map((coach) => ({ value: String(coach.profileId), label: coach.displayName })),
  ];

  async function save() {
    setSaving(true);
    setErrors({});
    setFailure(null);
    setSaved(false);
    try {
      await api.patch<BenefitMemberContextRow>(`/benefits/admin/member-context/${row.profileId}`, draft);
      setSaved(true);
      onSaved();
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors.length > 0) {
        setErrors(Object.fromEntries(error.fieldErrors.map((e) => [e.field, e.message])));
      } else {
        setFailure(error instanceof Error ? error.message : 'Failed to save');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-md-2">
      <p className="text-body-sm text-text-subtitle">
        Accrual does not run for anyone whose start date is missing, so nothing is inferred here.
        An incomplete record simply waits.
      </p>
      <div className="grid grid-cols-1 gap-md-2 sm:grid-cols-2">
        <FormField label="Employment start date" error={errors.originalStartDate}>
          {({ id, invalid }) => (
            <DatePicker
              id={id}
              invalid={invalid}
              value={fromIsoDate(draft.originalStartDate)}
              onChange={(d) => setDraft({ ...draft, originalStartDate: d ? toIsoDate(d) : null })}
              placeholder="Not set"
            />
          )}
        </FormField>
        <FormField label="Payment rail" error={errors.paymentRail}>
          {({ id, invalid }) => (
            <Dropdown
              id={id}
              invalid={invalid}
              options={RAIL_OPTIONS}
              value={draft.paymentRail ?? NOT_SET}
              onChange={(v) => setDraft({ ...draft, paymentRail: orNull(v) as BenefitPaymentRail | null })}
            />
          )}
        </FormField>
        <FormField label="Country" error={errors.workCountry}>
          {({ id, invalid }) => (
            <Combobox
              id={id}
              invalid={invalid}
              options={COUNTRY_OPTIONS}
              value={draft.workCountry ?? NOT_SET}
              // Clearing the region with the country is deliberate: a region
              // only means anything within its own country, and the server
              // would reject a stale one anyway.
              onChange={(v) => setDraft({ ...draft, workCountry: orNull(v), workRegion: null })}
            />
          )}
        </FormField>
        <FormField label="State / province" required={regionRequired} error={errors.workRegion}>
          {({ id, invalid }) => (
            <Combobox
              id={id}
              invalid={invalid}
              // A country with no subdivision list takes a null region, which is
              // exactly what a country-wide row in the floor table means.
              disabled={regions.length === 0}
              placeholder="Not applicable"
              options={regions.length === 0 ? [] : [{ value: NOT_SET, label: '— not set —' }, ...regions]}
              value={regions.length === 0 ? '' : (draft.workRegion ?? NOT_SET)}
              onChange={(v) => setDraft({ ...draft, workRegion: orNull(v) })}
            />
          )}
        </FormField>
        <FormField label="Coach" error={errors.coachProfileId}>
          {({ id, invalid }) => (
            <Combobox
              id={id}
              invalid={invalid}
              options={coachOptions}
              value={draft.coachProfileId === null ? NOT_SET : String(draft.coachProfileId)}
              onChange={(v) => setDraft({ ...draft, coachProfileId: v === NOT_SET ? null : Number(v) })}
            />
          )}
        </FormField>
      </div>
      {failure && <Alert variant="error">{failure}</Alert>}
      {saved && <Alert variant="success">Benefits data saved.</Alert>}
      <div className="flex justify-end">
        <Button onClick={() => { void save(); }} isLoading={saving}>Save benefits</Button>
      </div>
    </div>
  );
}
