// apps/server/scripts/report-scheduler-slack-columns.ts
//
//   cd apps/server && npx tsx scripts/report-scheduler-slack-columns.ts
//
// Adds Slack delivery to report_schedule (owner-approved 2026-10-13, issue #1268). Additive:
// new nullable columns, and send_day made nullable because Slack schedules use send_days.
// Existing rows read as delivery 'email' and are otherwise unchanged. Idempotent: skips
// columns that already exist.

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';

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

const COLUMNS: Array<[string, string]> = [
  ['delivery', "ENUM('email','slack') NOT NULL DEFAULT 'email' AFTER report_kind"],
  ['send_days', 'JSON NULL AFTER send_day'],
  ['send_time', 'CHAR(5) NULL AFTER send_days'],
  ['slack_target', "ENUM('alerts','comms','custom') NULL AFTER recipients"],
  ['slack_channel_id', 'VARCHAR(40) NULL AFTER slack_target'],
  ['tag_roles', 'JSON NULL AFTER slack_channel_id'],
];

async function main(): Promise<void> {
  await loadSecrets();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { argosPool } = require('../src/config/database');
  const c: PoolConnection = await argosPool.getConnection();
  try {
    const [existing] = await c.query<RowDataPacket[]>('DESCRIBE report_schedule');
    const have = new Set(existing.map((r) => String(r.Field)));
    for (const [name, def] of COLUMNS) {
      if (have.has(name)) { console.log(`${name}: already present`); continue; }
      await c.query(`ALTER TABLE report_schedule ADD COLUMN ${name} ${def}`);
      console.log(`${name}: added`);
    }
    await c.query('ALTER TABLE report_schedule MODIFY COLUMN send_day TINYINT NULL');
    console.log('send_day: nullable');

    const [rows] = await c.query<RowDataPacket[]>('DESCRIBE report_schedule');
    for (const r of rows) console.log(r.Field, r.Type, r.Null, r.Default);
    const [count] = await c.query<RowDataPacket[]>(
      'SELECT delivery, report_kind, COUNT(*) n FROM report_schedule GROUP BY 1, 2');
    console.log('rows:', JSON.stringify(count));
  } finally {
    c.release();
    await argosPool.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
