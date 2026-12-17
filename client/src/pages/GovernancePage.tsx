import React, { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { PageHeader, Tabs } from "../components";
import { useAuthStore } from "../stores/authStore";
import { useInstitution } from "../hooks/useInstitution";
import { IntegrationsTab } from "./governance/IntegrationsTab";
import { RemindersTab } from "./governance/RemindersTab";
import { DataGovernanceTab } from "./governance/DataGovernanceTab";
import { CustomBuilderTab } from "./governance/CustomBuilderTab";
import { ErpTab } from "./governance/ErpTab";
import { PermissionsTab } from "./governance/PermissionsTab";

type TabId = "integrations" | "erp" | "reminders" | "data" | "builder" | "permissions";

const TABS: Array<{
  id: TabId;
  label: string;
  icon: string;
  roles: string[];
  module?: string;
}> = [
  {
    id: "integrations",
    label: "Integrations",
    icon: "bi-plug",
    roles: ["ADMIN", "PRINCIPAL"],
  },
  {
    id: "erp",
    label: "ERP & HRMS",
    icon: "bi-hdd-network",
    roles: ["ADMIN", "PRINCIPAL"],
  },
  {
    id: "reminders",
    label: "Reminders",
    icon: "bi-bell",
    roles: ["ADMIN", "PRINCIPAL", "DEAN"],
  },
  {
    id: "data",
    label: "Data governance",
    icon: "bi-database-lock",
    roles: ["ADMIN", "PRINCIPAL"],
  },
  {
    id: "permissions",
    label: "Role permissions",
    icon: "bi-person-lock",
    roles: ["ADMIN", "PRINCIPAL"],
  },
  {
    id: "builder",
    label: "Custom forms, fields & reports",
    icon: "bi-ui-checks-grid",
    roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
    module: "customBuilder",
  },
];

/** Integrations, reminders, data governance and the custom builder: how the institution runs FacultyCore. */
const GovernancePage: React.FC = () => {
  const role = useAuthStore((s) => s.user?.role ?? "FACULTY");
  const { enabledModules } = useInstitution();
  const [params, setParams] = useSearchParams();
  const visible = TABS.filter(
    (t) =>
      t.roles.includes(role) &&
      (!t.module ||
        !enabledModules.length ||
        enabledModules.includes(t.module)),
  );
  const requested = params.get("tab") as TabId | null;
  const active = visible.some((t) => t.id === requested)
    ? (requested as TabId)
    : visible[0]?.id;

  useEffect(() => {
    if (active && requested !== active)
      setParams({ tab: active }, { replace: true });
  }, [requested, active, setParams]);

  return (
    <div>
      <PageHeader
        title="Integrations & governance"
        subtitle="Connected sources, automatic reminders, how long data is kept, and the institution's own fields and reports."
      />
      {!active ? (
        <p className="text-muted mt-3">
          Nothing here is available to your role. Custom fields and reports are
          an optional module an administrator can switch on in Settings.
        </p>
      ) : (
        <>
          <Tabs
            tabs={visible.map(({ id, label, icon }) => ({ id, label, icon }))}
            activeTab={active}
            onChange={(id) => setParams({ tab: id })}
            aria-label="Integrations and governance sections"
          />
          <div className="mt-3">
            {active === "integrations" && <IntegrationsTab />}
            {active === "erp" && <ErpTab />}
            {active === "reminders" && <RemindersTab />}
            {active === "data" && <DataGovernanceTab />}
            {active === "builder" && <CustomBuilderTab />}
            {active === "permissions" && <PermissionsTab />}
          </div>
        </>
      )}
    </div>
  );
};

export default GovernancePage;
