// apps/server/src/modules/report-scheduler/routes.ts
import { Router, Request, Response } from 'express';
import { CreateScheduleRequest, CreateSlackScheduleRequest, UpdateScheduleRequest } from '@argos/types';
import { checkModulePermission } from '../admin/modulePermissions/middleware';
import {
  createSchedule, createSlackSchedule, deleteSchedule, getSchedule, getWebsiteSlackChannels,
  listSchedules, updateSchedule,
} from './service';
import {
  validateName, validateRecipients, validateScheduleComposition, validateSendDay,
  validateSendDays, validateSendTime, validateSlackChannel, validateSlackReportKind,
  validateSlackTarget, validateTagRoles,
} from './validate';
import { sendNow } from './dispatch';
import { log } from '../../utils/log';

const SEM_MODULE_SLUG = 'sem';
const router = Router();

/** The signed-in user's email, used only to record who created a schedule. */
function actor(req: Request): string | null {
  const user = req.user as { email?: unknown } | undefined;
  return typeof user?.email === 'string' ? user.email : null;
}

/** Exported only so its throw behaviour can be unit-tested without standing up Express. */
export function idParam(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new Error('invalid schedule id');
  return id;
}

/** Read access is whatever the parent /sem mount already required. */
router.get('/', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await listSchedules() });
  } catch (error: any) {
    log.error('ReportScheduler', 'Failed to list schedules:', error);
    res.status(500).json({ success: false, error: 'Failed to list schedules' });
  }
});

/** A website's alerts and comms channels from Client Management, so the page can show them. */
router.get('/channels/:websiteId', async (req: Request, res: Response): Promise<void> => {
  const websiteId = Number(req.params.websiteId);
  if (!Number.isInteger(websiteId) || websiteId < 1) {
    res.status(400).json({ success: false, error: 'Invalid website id' });
    return;
  }
  try {
    res.json({ success: true, data: await getWebsiteSlackChannels(websiteId) });
  } catch (error: unknown) {
    log.error('ReportScheduler', 'Failed to read Slack channels:', error);
    res.status(500).json({ success: false, error: 'Failed to read Slack channels' });
  }
});

router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  let id: number;
  try {
    id = idParam(req);
  } catch (error: any) {
    // A malformed id is the caller's fault and must read as 400, validated in its own try
    // so a database failure below cannot be mistaken for a bad request.
    res.status(400).json({ success: false, error: error?.message || 'Invalid schedule id' });
    return;
  }

  try {
    const schedule = await getSchedule(id);
    if (!schedule) {
      res.status(404).json({ success: false, error: 'Schedule not found' });
      return;
    }
    res.json({ success: true, data: schedule });
  } catch (error: any) {
    log.error('ReportScheduler', 'Failed to read schedule:', error);
    res.status(500).json({ success: false, error: 'Failed to read schedule' });
  }
});

/**
 * Creating a schedule commits to emailing a client on a recurring basis, so it is an admin
 * action even though viewing is not.
 */
router.post(
  '/',
  checkModulePermission(SEM_MODULE_SLUG, 'admin'),
  async (req: Request, res: Response): Promise<void> => {
    let payload: CreateScheduleRequest;
    try {
      const body = req.body as Record<string, unknown>;
      const websiteId = Number(body.websiteId);
      if (!Number.isInteger(websiteId) || websiteId < 1) {
        throw new Error('websiteId is required');
      }
      payload = {
        websiteId,
        name: validateName(body.name),
        composition: validateScheduleComposition(body.composition),
        sendDay: validateSendDay(body.sendDay),
        recipients: validateRecipients(body.recipients),
        isEnabled: body.isEnabled === true,
      };
    } catch (error: any) {
      // A rejected request is the caller's fault and must read as 400, validated in its own
      // try so a database failure below cannot be mistaken for a bad request.
      res.status(400).json({ success: false, error: error?.message || 'Invalid schedule' });
      return;
    }

    try {
      const id = await createSchedule(payload, actor(req));
      res.status(201).json({ success: true, data: await getSchedule(id) });
    } catch (error: any) {
      log.error('ReportScheduler', 'Failed to create schedule:', error);
      res.status(500).json({ success: false, error: 'Failed to create schedule' });
    }
  }
);

/** Creating a Slack schedule commits to posting in a client channel, so it is admin-only too. */
router.post(
  '/slack',
  checkModulePermission(SEM_MODULE_SLUG, 'admin'),
  async (req: Request, res: Response): Promise<void> => {
    let payload: CreateSlackScheduleRequest;
    try {
      const body = req.body as Record<string, unknown>;
      const websiteId = Number(body.websiteId);
      if (!Number.isInteger(websiteId) || websiteId < 1) {
        throw new Error('websiteId is required');
      }
      const slackTarget = validateSlackTarget(body.slackTarget);
      payload = {
        websiteId,
        name: validateName(body.name),
        reportKind: validateSlackReportKind(body.reportKind),
        sendDays: validateSendDays(body.sendDays),
        sendTime: validateSendTime(body.sendTime),
        slackTarget,
        slackChannelId: validateSlackChannel(slackTarget, body.slackChannelId),
        tagRoles: validateTagRoles(body.tagRoles ?? []),
        isEnabled: body.isEnabled === true,
      };
    } catch (error: unknown) {
      res.status(400).json({ success: false, error: (error instanceof Error && error.message) || 'Invalid schedule' });
      return;
    }

    try {
      const id = await createSlackSchedule(payload, actor(req));
      res.status(201).json({ success: true, data: await getSchedule(id) });
    } catch (error: unknown) {
      log.error('ReportScheduler', 'Failed to create Slack schedule:', error);
      res.status(500).json({ success: false, error: 'Failed to create schedule' });
    }
  }
);

/** Posts a Slack schedule's report now. Outside production it goes to #test-channel. */
router.post(
  '/:id/send-now',
  checkModulePermission(SEM_MODULE_SLUG, 'admin'),
  async (req: Request, res: Response): Promise<void> => {
    let id: number;
    try {
      id = idParam(req);
    } catch (error: unknown) {
      res.status(400).json({ success: false, error: (error instanceof Error && error.message) || 'Invalid schedule id' });
      return;
    }

    try {
      const result = await sendNow(id);
      if (result.outcome === 'not-found') {
        res.status(404).json({ success: false, error: 'Schedule not found' });
        return;
      }
      if (result.outcome === 'not-slack') {
        res.status(400).json({ success: false, error: 'Send now is available for Slack schedules only' });
        return;
      }
      if (result.outcome === 'busy') {
        res.status(409).json({ success: false, error: 'A send for today is already running. Try again in a few minutes.' });
        return;
      }
      if (result.outcome === 'test-failed') {
        res.status(502).json({ success: false, error: `Test send to #test-channel failed: ${result.error}` });
        return;
      }
      res.json({ success: true, data: await getSchedule(id) });
    } catch (error: unknown) {
      log.error('ReportScheduler', 'Send now failed:', error);
      res.status(500).json({ success: false, error: 'Send now failed' });
    }
  }
);

router.put(
  '/:id',
  checkModulePermission(SEM_MODULE_SLUG, 'admin'),
  async (req: Request, res: Response): Promise<void> => {
    let id: number;
    let payload: UpdateScheduleRequest;
    try {
      id = idParam(req);
      const body = req.body as Record<string, unknown>;
      payload = {};
      if (body.name !== undefined) payload.name = validateName(body.name);
      if (body.composition !== undefined) {
        payload.composition = validateScheduleComposition(body.composition);
      }
      if (body.sendDay !== undefined) payload.sendDay = validateSendDay(body.sendDay);
      if (body.recipients !== undefined) {
        payload.recipients = validateRecipients(body.recipients);
      }
      if (body.isEnabled !== undefined) payload.isEnabled = body.isEnabled === true;
      if (body.sendDays !== undefined) payload.sendDays = validateSendDays(body.sendDays);
      if (body.sendTime !== undefined) payload.sendTime = validateSendTime(body.sendTime);
      if (body.tagRoles !== undefined) payload.tagRoles = validateTagRoles(body.tagRoles);
      if (body.slackTarget !== undefined) {
        payload.slackTarget = validateSlackTarget(body.slackTarget);
        payload.slackChannelId = validateSlackChannel(payload.slackTarget, body.slackChannelId);
      } else if (body.slackChannelId !== undefined) {
        throw new Error('slackChannelId must be sent together with slackTarget');
      }
    } catch (error: any) {
      res.status(400).json({ success: false, error: error?.message || 'Invalid schedule' });
      return;
    }

    try {
      const outcome = await updateSchedule(id, payload);
      if (outcome === 'no-fields') {
        res.status(400).json({ success: false, error: 'Nothing to update' });
        return;
      }
      if (outcome === 'not-found') {
        res.status(404).json({ success: false, error: 'Schedule not found' });
        return;
      }
      res.json({ success: true, data: await getSchedule(id) });
    } catch (error: any) {
      log.error('ReportScheduler', 'Failed to update schedule:', error);
      res.status(500).json({ success: false, error: 'Failed to update schedule' });
    }
  }
);

router.delete(
  '/:id',
  checkModulePermission(SEM_MODULE_SLUG, 'admin'),
  async (req: Request, res: Response): Promise<void> => {
    let id: number;
    try {
      id = idParam(req);
    } catch (error: any) {
      // A malformed id is the caller's fault and must read as 400, validated in its own try
      // so a database failure below cannot be mistaken for a bad request.
      res.status(400).json({ success: false, error: error?.message || 'Invalid schedule id' });
      return;
    }

    try {
      const removed = await deleteSchedule(id);
      if (!removed) {
        res.status(404).json({ success: false, error: 'Schedule not found' });
        return;
      }
      res.json({ success: true, data: { deleted: true } });
    } catch (error: any) {
      log.error('ReportScheduler', 'Failed to delete schedule:', error);
      res.status(500).json({ success: false, error: 'Failed to delete schedule' });
    }
  }
);

export const reportScheduleRoutes = router;
