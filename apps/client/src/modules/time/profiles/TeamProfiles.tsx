// apps/client/src/modules/time/profiles/TeamProfiles.tsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AssignableUser,
  BenefitCoachOption,
  BenefitMemberContextRow,
  ProfileWithRate,
  TimeProfileRate,
  TimeSetupPayload,
} from '@argos/types';
import { BENEFIT_PAYMENT_RAIL_LABELS } from '@argos/types';
import { Plus } from 'lucide-react';
import {
  Alert, Badge, Button, DataTable, EmptyState, ErrorState, Loading, Page, PageHeader, PageToolbar, Section,
} from '@/components/ui';
import type { DataTableColumn } from '@/components/ui';
import { api } from '@/lib/api';
import NewProfileModal from './NewProfileModal';
import ProfileModal from './ProfileModal';
import { formatRate, toIsoDate, userName } from './profileFormat';

/** Benefits fields as the status column names them (EQ-02's `missing` list). */
const FIELD_LABELS: Record<string, string> = {
  originalStartDate: 'Start date',
  workCountry: 'Country',
  workRegion: 'State / province',
  paymentRail: 'Payment rail',
  coachProfileId: 'Coach',
};

/** One person: their time profile joined to their benefits record, both keyed on time_profile.id. */
interface TeamRow extends ProfileWithRate {
  id: number;
  benefits: BenefitMemberContextRow | null;
}

/**
 * The hint shown under "No rate yet" naming the earliest future-dated rate,
 * so a launch rate dated at go-live doesn't read as a failed save. A
 * convenience only: if this caller cannot view rates, or the request fails,
 * it renders nothing rather than an error.
 */
function NoRateHint({ profileId }: { profileId: number }) {
  const [effectiveFrom, setEffectiveFrom] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const today = toIsoDate(new Date());
    api.get<TimeProfileRate[]>(`/time/admin/profiles/${profileId}/rates`)
      .then((rates) => {
        if (cancelled) return;
        const earliest = rates
          .filter((r) => r.effectiveFrom > today)
          .reduce<string | null>((soonest, r) => (soonest === null || r.effectiveFrom < soonest ? r.effectiveFrom : soonest), null);
        setEffectiveFrom(earliest);
      })
      .catch(() => { /* hint only — nothing to show on failure */ });
    return () => { cancelled = true; };
  }, [profileId]);

  if (effectiveFrom === null) return null;
  return <div className="text-body-xs text-text-warning-strong">Scheduled from {effectiveFrom}</div>;
}

function BenefitsStatus({ row }: { row: TeamRow }) {
  if (row.benefits === null) return <span className="text-text-caption">—</span>;
  if (row.benefits.missing.length === 0) return <Badge variant="success" appearance="soft">Complete</Badge>;
  return (
    <Badge variant="warning" appearance="soft">
      {`Missing: ${row.benefits.missing.map((field) => FIELD_LABELS[field] ?? field).join(', ')}`}
    </Badge>
  );
}

/**
 * Everything about a team member in one place: who they are and how they are
 * tracked (time module) and the benefits master data that drives accrual and
 * payment. The two halves still save through their own endpoints, so each
 * keeps its own validation.
 */
export default function TeamProfiles() {
  const [access, setAccess] = useState<'checking' | 'denied' | 'granted'>('checking');
  const [profiles, setProfiles] = useState<ProfileWithRate[]>([]);
  const [benefitRows, setBenefitRows] = useState<BenefitMemberContextRow[] | null>(null);
  const [coaches, setCoaches] = useState<BenefitCoachOption[]>([]);
  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [benefitsError, setBenefitsError] = useState<string | null>(null);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  // Admin-only start to finish. The server-supplied `canManage` flag is checked
  // first, so the UI never infers permission from a failed request.
  useEffect(() => {
    let cancelled = false;
    api.get<TimeSetupPayload>('/time/setup')
      .then((payload) => { if (!cancelled) setAccess(payload.canManage ? 'granted' : 'denied'); })
      .catch(() => { if (!cancelled) setAccess('denied'); });
    return () => { cancelled = true; };
  }, []);

  // Both halves reload after any save: a changed name or active flag shows up
  // on the benefits side (and in the coach list) too.
  const reload = useCallback(async () => {
    const [profileResult, benefitsResult] = await Promise.allSettled([
      api.get<ProfileWithRate[]>('/time/admin/profiles'),
      Promise.all([
        api.get<BenefitMemberContextRow[]>('/benefits/admin/member-context'),
        api.get<BenefitCoachOption[]>('/benefits/admin/coach-options'),
      ]),
    ]);
    if (profileResult.status === 'fulfilled') {
      setProfiles(profileResult.value);
      setLoadError(null);
    } else {
      setLoadError(profileResult.reason instanceof Error ? profileResult.reason.message : 'Failed to load profiles');
    }
    if (benefitsResult.status === 'fulfilled') {
      setBenefitRows(benefitsResult.value[0]);
      setCoaches(benefitsResult.value[1]);
      setBenefitsError(null);
    } else {
      setBenefitRows(null);
      setBenefitsError(benefitsResult.reason instanceof Error ? benefitsResult.reason.message : 'Failed to load');
    }
  }, []);

  useEffect(() => {
    if (access !== 'granted') return;
    void reload().finally(() => setLoading(false));
    api.get<AssignableUser[]>('/time/admin/assignable-users')
      .then(setUsers)
      .catch((err) => setUsersError(err instanceof Error ? err.message : 'Failed to load users'));
  }, [access, reload]);

  const rows = useMemo<TeamRow[]>(() => {
    const benefitsById = new Map((benefitRows ?? []).map((b) => [b.profileId, b]));
    return profiles
      .map((p) => ({ ...p, id: p.profile.id, benefits: benefitsById.get(p.profile.id) ?? null }))
      .sort((a, b) => Number(b.profile.isActive) - Number(a.profile.isActive)
        || a.profile.displayName.localeCompare(b.profile.displayName));
  }, [profiles, benefitRows]);

  const linkedUserIds = useMemo(
    () => new Set(profiles.map((p) => p.profile.userId).filter((id): id is number => id !== null)),
    [profiles],
  );

  const usersById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  const userLabel = useCallback((userId: number | null) => {
    if (userId === null) return '—';
    const user = usersById.get(userId);
    return user ? userName(user) : `User #${userId}`;
  }, [usersById]);

  const incomplete = rows.filter((r) => r.profile.isActive && (r.benefits?.missing.length ?? 0) > 0).length;
  const selected = rows.find((r) => r.id === selectedId) ?? null;

  const columns: DataTableColumn<TeamRow>[] = [
    {
      header: 'Name',
      accessor: (r) => (
        <span className="inline-flex items-center gap-sm">
          <span className="font-medium text-text-primary">{r.profile.displayName}</span>
          {!r.profile.isActive && <Badge variant="neutral" appearance="soft" icon={null}>Inactive</Badge>}
        </span>
      ),
      sortable: true,
      sortValue: (r) => r.profile.displayName,
    },
    {
      header: 'Linked user',
      accessor: (r) => userLabel(r.profile.userId),
      sortable: true,
      sortValue: (r) => userLabel(r.profile.userId),
    },
    {
      header: 'Hourly',
      accessor: (r) => (r.profile.isPaidHourly ? 'Yes' : 'No'),
      sortable: true,
      sortValue: (r) => Number(r.profile.isPaidHourly),
    },
    {
      header: 'Current rate',
      accessor: (r) => (
        <>
          {formatRate(r.effectiveRate)}
          {r.effectiveRate === null && <NoRateHint profileId={r.id} />}
        </>
      ),
      sortable: true,
      // Undefined when this viewer may not see cost, which sorts last rather than as zero.
      sortValue: (r) => r.effectiveRate?.costRate ?? null,
    },
    {
      header: 'Payment rail',
      accessor: (r) => (r.benefits?.paymentRail ? BENEFIT_PAYMENT_RAIL_LABELS[r.benefits.paymentRail] : '—'),
      sortable: true,
      sortValue: (r) => r.benefits?.paymentRail ?? null,
    },
    {
      header: 'Coach',
      accessor: (r) => r.benefits?.coachDisplayName ?? '—',
      sortable: true,
      sortValue: (r) => r.benefits?.coachDisplayName ?? null,
    },
    {
      header: 'Benefits data',
      accessor: (r) => <BenefitsStatus row={r} />,
      sortable: true,
      sortValue: (r) => r.benefits?.missing.length ?? null,
    },
  ];

  if (access === 'checking' || (access === 'granted' && loading)) return <Loading />;

  if (access === 'denied') {
    return (
      <Page>
        <EmptyState
          title="Time administrators only"
          description="This screen manages team profiles, pay rates and benefits data. If you need a change here, ask a time administrator."
        />
      </Page>
    );
  }

  if (loadError && profiles.length === 0) {
    return (
      <Page>
        <ErrorState title="Could not load profiles" description={loadError} />
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader
        title="Team Profiles"
        description="Who is tracked and at what rate, plus the start date, jurisdiction, payment rail and coach that benefits run on. Click a person to edit them."
      >
        <PageToolbar>
          <Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>New profile</Button>
        </PageToolbar>
      </PageHeader>

      {loadError && <Alert variant="error">{loadError}</Alert>}
      {benefitsError && <Alert variant="error" title="Benefits data could not be loaded">{benefitsError}</Alert>}
      {usersError && <Alert variant="error" title="Argos users could not be loaded">{usersError}</Alert>}
      {incomplete > 0 && (
        <Alert variant="warning">
          {`${incomplete} active ${incomplete === 1 ? 'person is' : 'people are'} missing benefits data. Accrual waits until it is complete.`}
        </Alert>
      )}

      <Section title={`Profiles (${rows.length})`}>
        <DataTable
          keyField="id"
          data={rows}
          columns={columns}
          onRowClick={(r) => setSelectedId(r.id)}
          emptyMessage="No profiles yet. Create one with New profile."
          alignTop
        />
      </Section>

      {selected && (
        <ProfileModal
          key={selected.id}
          profile={selected.profile}
          benefits={selected.benefits}
          users={users}
          linkedUserIds={linkedUserIds}
          coaches={coaches}
          onClose={() => setSelectedId(null)}
          onChanged={() => { void reload(); }}
        />
      )}

      {creating && (
        <NewProfileModal
          users={users}
          linkedUserIds={linkedUserIds}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            void reload();
          }}
        />
      )}
    </Page>
  );
}
