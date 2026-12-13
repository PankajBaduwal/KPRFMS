import React, { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader, Tabs } from '../components';
import { useAuthStore } from '../stores/authStore';
import { ResearchSummaryTab } from './research/ResearchSummaryTab';
import { ConfirmationsTab, DuplicatesTab } from './research/ReviewTabs';
import { CitationsTab } from './research/CitationsTab';
import { FundingTab } from './research/FundingTab';

type TabId = 'summary' | 'funding' | 'confirm' | 'duplicates' | 'citations';
const REVIEWERS = ['ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'];

const TABS: Array<{ id: TabId; label: string; icon: string; roles: string[] }> = [
  { id: 'summary', label: 'Summary', icon: 'bi-bar-chart', roles: REVIEWERS },
  { id: 'funding', label: 'Funding & grants', icon: 'bi-cash-coin', roles: REVIEWERS },
  { id: 'confirm', label: 'Papers that list me', icon: 'bi-person-check', roles: ['PRINCIPAL', 'DEAN', 'HOD', 'FACULTY'] },
  { id: 'duplicates', label: 'Duplicate review', icon: 'bi-files', roles: REVIEWERS },
  { id: 'citations', label: 'Citation metrics', icon: 'bi-graph-up', roles: ['ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'FACULTY'] },
];

/**
 * Research outputs: institution and department totals with each paper counted once, author
 * confirmations, the duplicate review queue, and Scopus / Web of Science / Scholar profiles.
 */
const ResearchOutputsPage: React.FC = () => {
  const role = useAuthStore((s) => s.user?.role) ?? 'FACULTY';
  const [params, setParams] = useSearchParams();
  const visible = TABS.filter((t) => t.roles.includes(role));
  const requested = params.get('tab') as TabId | null;
  const active: TabId = visible.some((t) => t.id === requested) ? (requested as TabId) : (visible[0]?.id ?? 'confirm');

  useEffect(() => {
    if (requested !== active) setParams({ tab: active }, { replace: true });
  }, [requested, active, setParams]);

  return (
    <div>
      <PageHeader title="Research outputs" subtitle="Each paper, patent and copyright counted once, with every author linked to it." />
      <Tabs tabs={visible.map(({ id, label, icon }) => ({ id, label, icon }))} activeTab={active} onChange={(id) => setParams({ tab: id })} aria-label="Research output sections" />
      <div className="mt-3">
        {active === 'summary' && <ResearchSummaryTab role={role} />}
        {active === 'funding' && <FundingTab role={role} />}
        {active === 'confirm' && <ConfirmationsTab />}
        {active === 'duplicates' && <DuplicatesTab />}
        {active === 'citations' && <CitationsTab role={role} reviewer={REVIEWERS.includes(role)} />}
      </div>
    </div>
  );
};

export default ResearchOutputsPage;
