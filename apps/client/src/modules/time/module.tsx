// apps/client/src/modules/time/module.tsx
import { ModulesConfig, moduleRegistry } from '@argos/types';
import { Clock } from 'lucide-react';

import DailyLog from './daily/DailyLog';
import WeeklyView from './weekly/WeeklyView';
import TimeSetup from './setup/TimeSetup';
import TeamProfiles from './profiles/TeamProfiles';
import SubmissionDashboard from './submissions/SubmissionDashboard';
import Reports from './reports/Reports';
import Profitability from './profitability/Profitability';
import MyClients from './my-clients/MyClients';
import BenefitsExceptions from './benefits/BenefitsExceptions';
import BenefitsBalances from './benefits/BenefitsBalances';
import BenefitsApprovals from './benefits/BenefitsApprovals';
import BenefitsFloatingHolidays from './benefits/BenefitsFloatingHolidays';
import BenefitsPolicy from './benefits/BenefitsPolicy';
import BenefitsMyView from './benefits/BenefitsMyView';

// `slug` must match the module row's slug, which is how the server resolves
// permissions. The numeric id is never referenced.
const timeModule: ModulesConfig = {
  title: 'Time Tracking',
  slug: 'time',
  icon: Clock,
  basePath: '/time',
  features: [
    {
      name: 'Daily Log',
      path: '/daily',
      component: DailyLog,
    },
    {
      name: 'Weekly Review',
      path: '/weekly',
      component: WeeklyView,
    },
    {
      name: 'Setup',
      path: '/setup',
      component: TimeSetup,
      requiresAdmin: true,
    },
    {
      // Profile, rates and benefits master data for each person. The benefits
      // half lives here because it sits on time_profile too; its endpoints
      // gate on this same module's admin flag.
      name: 'Team Profiles',
      path: '/profiles',
      component: TeamProfiles,
      requiresAdmin: true,
    },
    {
      name: 'Submissions & Payment',
      path: '/submissions',
      component: SubmissionDashboard,
      requiresAdmin: true,
    },
    {
      name: 'Reports',
      path: '/reports',
      component: Reports,
    },
    {
      // Profitability by Client, Phase 4: every member's own clients, forecast and pace. Not admin:
      // hours only, and the server decides whose page a viewer may open.
      name: 'My Clients',
      path: '/my-clients',
      component: MyClients,
    },
    {
      // Phase 3: replaces Hours vs Forecast once validated (R3.8). Open to every Time user: admins
      // get the financial report and the forecast inputs as tabs; everyone else only the hours-only
      // tab. The financial routes check canViewCost server-side regardless.
      name: 'Profitability',
      path: '/profitability',
      component: Profitability,
    },
    {
      // §14's individual view. The only benefits tab that is not
      // administrative: every team member has one, and it reads nothing but
      // their own record — which is why it carries no `requiresAdmin` and the
      // tabs below it all do.
      name: 'My Benefits',
      path: '/benefits/me',
      component: BenefitsMyView,
    },
    {
      // PC-10's policy admin. Every other figure in the module derives from
      // what is configured here.
      name: 'Policy',
      path: '/benefits/policy',
      component: BenefitsPolicy,
      requiresAdmin: true,
    },
    {
      // LG-05's balances. Read-only, and the first surface on which the
      // ledger's arithmetic is visible to a person rather than to a query —
      // which is what makes it the place a migration gets verified.
      name: 'Balances',
      path: '/benefits/balances',
      component: BenefitsBalances,
      requiresAdmin: true,
    },
    {
      // EQ-01's queue. A sibling tab rather than a panel on Team Profiles: the
      // two are read in opposite directions — Team Profiles is where a record is
      // edited, Exceptions is where the engine says which record to edit.
      name: 'Exceptions',
      path: '/benefits/exceptions',
      component: BenefitsExceptions,
      requiresAdmin: true,
    },
    {
      // NB-06's decisions. Separate from Exceptions, which lists a pending
      // approval as a symptom; this is where it is resolved.
      name: 'Approvals',
      path: '/benefits/approvals',
      component: BenefitsApprovals,
      requiresAdmin: true,
    },
    {
      // HD-06. A sibling tab rather than a panel on Team Profiles: that screen edits
      // a member's record, this one reports what their timesheets add up to.
      name: 'Holidays',
      path: '/benefits/holidays',
      component: BenefitsFloatingHolidays,
      requiresAdmin: true,
    },
  ],
};

moduleRegistry.register(timeModule);

export default timeModule;
