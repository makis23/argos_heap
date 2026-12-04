// apps/server/scripts/report-scheduler-budget-cutover.ts
//
//   cd apps/server && npx tsx scripts/report-scheduler-budget-cutover.ts           # dry run
//   cd apps/server && npx tsx scripts/report-scheduler-budget-cutover.ts --apply   # writes
//
// Moves the legacy budget MTD post (jobs id 6, /api/jobs/budget-checker-config) onto Slack
// report schedules (issue #1268). Run once, after the deploy that carries the dispatcher.
//
// For every website the legacy job covers (active client, a Google Ads account) it creates an
// ENABLED 'budget-pacing' schedule: every day, 09:30 PT, the website's client communications
// channel, no tags (the legacy post tagged no one). The comms channel is where the legacy post
// went: it was backfilled on 2026-10-14 from the channel each website's webhook posts to.
// Skipped and listed: websites with no comms channel, websites that already have a
// budget-pacing schedule, and websites none of whose Google Ads accounts can be read (the
// legacy job posts nothing for them either). Then sets jobs.status = 0 for id 6, in the same
// transaction, so no client gets the post twice.
//
// --apply is refused from 09:30 PT to midnight: the legacy post has gone out by then, and the
// new schedules would post a second time the same day.
//
// The dry run prints each website's legacy webhook presence beside its comms channel, so the
// two can be compared before anything is written.

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';

async function loadSecrets(): Promise<void> {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const secretName = nodeEnv === 'production' ? 'argosCredentials' : 'ArgosCredentialsDevelopment';
  const client = new SecretManagerServiceClient();
  const [version] = await client.accessSecretVersion({
    name: `projects/argos-31415/secrets/${secretName}/versions/latest`,
  });
  const payload = version.payload?.data?.toString();
  if (!payload) throw new Error('empty secret');
  for (const [k, v] of Object.entries(JSON.parse(payload) as Record<string, string>)) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

const LEGACY_JOB_ID = 6;

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  await loadSecrets();
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { argosPool } = require('../src/config/database');
  const { googleAdsCustomer } = require('../src/services/google-ads-api');
  const { pacificNow } = require('../src/modules/report-scheduler/dispatch');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const c: PoolConnection = await argosPool.getConnection();
  try {
    const [sites] = await c.query<RowDataPacket[]>(`
      SELECT w.id AS website_id, w.name,
             MAX(w.slack_webhook IS NOT NULL AND w.slack_webhook <> '') AS has_webhook,
             MAX(NULLIF(TRIM(wat.comms_slack_channel_id), '')) AS comms_channel,
             MAX(s.id) AS existing_schedule,
             GROUP_CONCAT(DISTINCT ga.id) AS google_ids
        FROM google_accounts ga
        JOIN websites w ON ga.site_id = w.id
        JOIN clients c ON w.client_id = c.id
        LEFT JOIN website_account_team wat ON wat.website_id = w.id
        LEFT JOIN report_schedule s ON s.website_id = w.id AND s.report_kind = 'budget-pacing'
       WHERE ga.id IS NOT NULL AND c.status = 'active'
       GROUP BY w.id, w.name
       ORDER BY w.name`);

    /** Whether at least one of the website's Google Ads accounts can be read. */
    const anyReadable = async (ids: string): Promise<boolean> => {
      for (const id of ids.split(',')) {
        try {
          await googleAdsCustomer(id).query('SELECT customer.id FROM customer LIMIT 1');
          return true;
        } catch {
          // Deactivated or no longer linked to the manager account: try the next one.
        }
      }
      return false;
    };

    const toCreate: RowDataPacket[] = [];
    for (const s of sites) {
      let action: string;
      if (s.existing_schedule) action = 'skip (has schedule)';
      else if (!s.comms_channel) action = 'SKIP (no comms channel)';
      else if (!(await anyReadable(String(s.google_ids)))) action = 'SKIP (no readable Google Ads account)';
      else { action = 'create'; toCreate.push(s); }
      console.log(`${String(s.name).padEnd(36)} webhook=${Number(s.has_webhook) ? 'yes' : 'no '} comms=${s.comms_channel ?? '-'}  ${action}`);
    }
    console.log(`\n${toCreate.length} to create, ${sites.length - toCreate.length} skipped.`);

    if (!apply) {
      console.log('Dry run. Re-run with --apply to write.');
      return;
    }
    const { time } = pacificNow();
    if (time >= '09:30') {
      console.log(`It is ${time} PT: today's legacy post has gone out, so the new schedules would post twice. Apply before 09:30 PT.`);
      return;
    }

    await c.beginTransaction();
    for (const s of toCreate) {
      await c.execute<ResultSetHeader>(
        `INSERT INTO report_schedule
           (website_id, name, report_kind, delivery, composition, send_days, send_time,
            recipients, slack_target, slack_channel_id, tag_roles, is_enabled, created_by)
         VALUES (?, 'Budget pacing', 'budget-pacing', 'slack', '{}', '[1,2,3,4,5,6,7]', '09:30',
                 '[]', 'comms', NULL, '[]', 1, 'cutover-script')`,
        [s.website_id]
      );
    }
    await c.execute(`UPDATE jobs SET status = 0 WHERE id = ?`, [LEGACY_JOB_ID]);
    await c.commit();
    console.log(`Created ${toCreate.length} schedules; legacy job ${LEGACY_JOB_ID} switched off.`);
  } catch (error) {
    await c.rollback().catch(() => undefined);
    throw error;
  } finally {
    c.release();
    await argosPool.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
