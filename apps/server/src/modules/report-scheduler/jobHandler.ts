// apps/server/src/modules/report-scheduler/jobHandler.ts
import { Request, Response } from 'express';
import { log } from '../../utils/log';
import { dispatchDueSlackSchedules } from './dispatch';

/** GET /api/jobs/report-schedules, every 30 minutes (cron.yaml). */
export async function reportSchedulesJobHandler(_req: Request, res: Response): Promise<void> {
  try {
    const result = await dispatchDueSlackSchedules();
    log.info('ReportScheduler', `Dispatch: ${result.due} due, ${result.claimed} sent or attempted`);
    res.json({ success: true, data: result });
  } catch (error: unknown) {
    log.error('ReportScheduler', 'Dispatch failed', error instanceof Error ? error.message : error);
    res.status(500).json({ success: false, error: 'Report schedule dispatch failed' });
  }
}
