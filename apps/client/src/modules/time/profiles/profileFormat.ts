// apps/client/src/modules/time/profiles/profileFormat.ts
import type { AssignableUser, ProfileRateView } from '@argos/types';

/** Local calendar date as 'YYYY-MM-DD' (not toISOString, which would shift it by the UTC offset). */
export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** 'YYYY-MM-DD' as a local-midnight Date for the DatePicker (`new Date(iso)` would read it as UTC). */
export function fromIsoDate(iso: string | null): Date | undefined {
  if (iso === null || iso === '') return undefined;
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function userName(user: AssignableUser): string {
  return user.name && user.name.trim() !== '' ? user.name : user.email;
}

export function formatRate(effectiveRate: ProfileRateView | null): string {
  if (effectiveRate === null) return 'No rate yet';
  if (effectiveRate.costRate === undefined || effectiveRate.billableRate === undefined) {
    return `${effectiveRate.roleName} (cost hidden)`;
  }
  return `${effectiveRate.roleName} — $${effectiveRate.costRate.toFixed(2)} cost / `
    + `$${effectiveRate.billableRate.toFixed(2)} bill`;
}
