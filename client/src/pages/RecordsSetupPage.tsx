import React, { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader, Tabs } from '../components';
import { useAuthStore } from '../stores/authStore';
import { DelegationsTab } from './setup/DelegationsTab';
import { ReportingPeriodsTab } from './setup/ReportingPeriodsTab';
import { FacultyAffiliationsTab } from './setup/FacultyAffiliationsTab';
import { StudentsTab } from './setup/StudentsTab';
import { PartnersTab } from './setup/PartnersTab';

type TabId = 'delegations' | 'periods' | 'affiliations' | 'students' | 'partners';

const TABS: Array<{ id: TabId; label: string; icon: string; roles: string[] }> = [
  { id: 'delegations', label: 'Delegated verification', icon: 'bi-person-check', roles: ['ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'] },
  { id: 'periods', label: 'Reporting periods', icon: 'bi-calendar-range', roles: ['ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'FACULTY'] },
  { id: 'affiliations', label: 'Faculty categories', icon: 'bi-person-vcard', roles: ['ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'] },
  { id: 'students', label: 'Students', icon: 'bi-mortarboard', roles: ['ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'] },
  { id: 'partners', label: 'Partner institutions', icon: 'bi-buildings', roles: ['ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'FACULTY'] },
];

/**
 * Records setup: the shared building blocks every research, appraisal and accreditation
 * report relies on — who may verify, which periods are reported, faculty categories,
 * the student list and the partner institution list.
 */
const RecordsSetupPage: React.FC = () => {
  const user = useAuthStore((s) => s.user);
  const role = user?.role ?? 'FACULTY';
  const [params, setParams] = useSearchParams();
  const visible = TABS.filter((t) => t.roles.includes(role));
  const requested = params.get('tab') as TabId | null;
  const active: TabId = visible.some((t) => t.id === requested) ? (requested as TabId) : (visible[0]?.id ?? 'periods');

  useEffect(() => {
    if (requested !== active) setParams({ tab: active }, { replace: true });
  }, [requested, active, setParams]);

  return (
    <div>
      <PageHeader title="Records setup" subtitle="Shared lists and rules that research records, reports and appraisals build on." />
      <Tabs tabs={visible.map(({ id, label, icon }) => ({ id, label, icon }))} activeTab={active} onChange={(id) => setParams({ tab: id })} aria-label="Records setup sections" />
      <div className="mt-3">
        {active === 'delegations' && <DelegationsTab role={role} departmentId={user?.departmentId} />}
        {active === 'periods' && <ReportingPeriodsTab canEdit={role === 'ADMIN'} />}
        {active === 'affiliations' && <FacultyAffiliationsTab role={role} />}
        {active === 'students' && <StudentsTab role={role} departmentId={user?.departmentId} />}
        {active === 'partners' && <PartnersTab canEdit={['ADMIN', 'PRINCIPAL', 'DEAN'].includes(role)} canDelete={role === 'ADMIN'} />}
      </div>
    </div>
  );
};

export default RecordsSetupPage;
