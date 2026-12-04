// apps/server/src/modules/report-scheduler/reports/index.ts
import type { SlackReportBuilder, SlackReportKind } from '@argos/types';
import { buildBudgetPacing } from './budget-pacing/build';

/** Every Slack report kind and its builder. A new kind adds one line here and one in SLACK_REPORT_KINDS. */
export const SLACK_REPORT_BUILDERS: Record<SlackReportKind, SlackReportBuilder> = {
  'budget-pacing': buildBudgetPacing,
};
