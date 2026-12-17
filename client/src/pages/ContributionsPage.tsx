import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button, PageHeader, Tabs } from "../components";
import { ROUTES } from "../constants/routes";
import { useAcademicYears } from "../hooks/useAcademicYears";
import { useAuthStore } from "../stores/authStore";
import { contributionApi, human, serviceApi, serviceReportApi, type Contribution, type ContributionOptions, type Overview, type Params, type ServiceOptions } from "../services/service-records.service";
import { Empty, Section, errorText, fmtDate } from "./setup/shared";
import { DataTable, Pick, ReportPanel, SearchBox, usePaged, type Column } from "./service/parts";
import { ContributionDetailModal, ContributionEditor, ContributionStatus, type ContributionTarget } from "./service/ContributionModals";
import { UnitsPanel } from "./service/UnitsPanel";

const columns = (who: boolean): Column<Contribution>[] => [
  { key: "title", label: "Contribution", sort: "title", cell: (r) => <><div className="fw-semibold">{r.title}</div><div className="small text-muted">{[r.categoryLabel, human(r.role).toLowerCase(), r.unitName].filter(Boolean).join(" · ")}</div></> },
  { key: "who", label: who ? "Faculty member" : "Recorded by", sort: "facultyName", cell: (r) => <>{r.facultyName}{r.participants.length > 0 && <div className="small text-muted">with {r.participants.length === 1 ? r.participants[0].name : `${r.participants.length} others`}</div>}</> },
  { key: "period", label: "Period", sort: "startDate", cell: (r) => <><span className="text-nowrap">{fmtDate(r.startDate)}{r.endDate ? ` – ${fmtDate(r.endDate)}` : " onwards"}</span><div className="small text-muted">{r.academicYear}</div></> },
  { key: "files", label: "Evidence", cell: (r) => r.documentIds.length || "None" },
  { key: "status", label: "Status", sort: "status", cell: (r) => <><ContributionStatus status={r.status} />{r.waitingFor && <div className="small text-muted">{r.waitingFor}</div>}</> },
];
const ContributionTable: React.FC<{ base: Params; who: boolean; options: ContributionOptions; departments?: Array<[string, string]>; refresh: number; onOpen: (id: string) => void; empty: string; category?: string }> = ({ base, who, options, departments = [], refresh, onOpen, empty, category }) => {
  const { years } = useAcademicYears();
  const [p, setP] = useState<Params>({ sort: "startDate", dir: "desc", page: 1, limit: 20, category });
  const state = usePaged(contributionApi.list, { ...base, ...p });
  const { reload } = state;
  useEffect(() => setP((x) => ({ ...x, category, page: 1 })), [category]);
  useEffect(() => {
    if (refresh) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);
  const set = (k: string) => (v: string) => setP((x) => ({ ...x, [k]: v, page: 1 }));
  return (
    <>
      <div className="d-flex flex-wrap gap-2 p-3 border-bottom">
        <SearchBox label="Title, person or unit" value={String(p.search ?? "")} onChange={set("search")} />
        <Pick label="Kind" all="Every kind" value={String(p.category ?? "")} onChange={set("category")} options={options.categories.map((c) => [c.key, c.label])} />
        {!base.waiting && <Pick label="Status" all="Every status" value={String(p.status ?? "")} onChange={set("status")} options={options.statuses.filter((s) => !who || s !== "DRAFT").map((s) => [s, s === "APPROVED" ? "Part approved" : s === "RETURNED_FOR_CORRECTION" ? "Needs correction" : human(s)])} />}
        <Pick label="Academic year" all="All years" value={String(p.academicYear ?? "")} onChange={set("academicYear")} options={years.map((y) => [y, y])} />
        {who && departments.length > 1 && <Pick label="Department" all="All departments" value={String(p.departmentId ?? "")} onChange={set("departmentId")} options={departments} />}
      </div>
      <DataTable columns={columns(who)} state={state} params={p} setParams={setP} empty={empty} icon="bi-building-check" actions={(r) => <Button size="sm" variant="secondary" aria-label={`Open ${r.title}`} onClick={() => onOpen(r._id)}>{r.canDecide ? "Review" : "Open"}</Button>} />
    </>
  );
};

const OverviewTab: React.FC<{ go: (tab: string, extra?: Record<string, string>) => void }> = ({ go }) => {
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    serviceReportApi.overview().then(setO, (e) => setError(errorText(e)));
  }, []);
  if (error) return <Empty icon="bi-exclamation-triangle" text={error} />;
  if (!o) return <p className="text-muted" role="status">Loading…</p>;
  return (
    <>
      <Section title={`Contributions in ${o.academicYear}`} subtitle={`${o.scopeName}. Each shared record is counted once.`}>
        <div className="table-responsive"><table className="table-custom w-100 mb-0"><thead><tr><th scope="col">Kind</th><th scope="col" className="text-end">Verified</th><th scope="col" className="text-end">Waiting</th></tr></thead>
          <tbody>{o.contributions.map((c) => <tr key={c.key}><td><button type="button" className="btn btn-link btn-sm p-0" onClick={() => go("records", { category: c.key })}>{c.name}</button></td><td className="text-end">{c.verified}</td><td className="text-end">{c.waiting}</td></tr>)}</tbody></table></div>
      </Section>
      <Section title="Laboratories & centres" actions={<Button size="sm" variant="secondary" onClick={() => go("units")}>Open the list</Button>}>
        <p className="small p-3 mb-0">{o.units.labs} active {o.units.labs === 1 ? "laboratory" : "laboratories"}, {o.units.centres} active {o.units.centres === 1 ? "centre" : "centres"}, {o.units.proposals} centre {o.units.proposals === 1 ? "proposal" : "proposals"} waiting, {o.units.suspended} suspended.</p>
      </Section>
    </>
  );
};

const ContributionsPage: React.FC = () => {
  const user = useAuthStore((s) => s.user);
  const role = user?.role ?? "FACULTY";
  const [params, setParams] = useSearchParams();
  const [options, setOptions] = useState<ContributionOptions | null>(null);
  const [service, setService] = useState<ServiceOptions | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState<ContributionTarget | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([contributionApi.options(), serviceApi.options()]).then(([c, s]) => { setOptions(c); setService(s); }, (e) => setError(errorText(e)));
  }, []);
  useEffect(() => {
    contributionApi.list({ scope: "team", waiting: "me", limit: 1 }).then((r) => setWaiting(r.total), () => undefined);
  }, [refresh]);
  const leader = role !== "FACULTY";
  const want = params.get("tab");
  const tabs = [
    ...(role !== "ADMIN" ? [{ id: "mine", label: "My contributions", icon: "bi-person-check" }] : []),
    ...(leader ? [{ id: "overview", label: "Overview", icon: "bi-bar-chart-line" }, { id: "records", label: role === "HOD" ? "Department contributions" : "All contributions", icon: "bi-folder2-open" }] : []),
    ...(leader || options?.canVerify || want === "queue" ? [{ id: "queue", label: "Waiting for me", icon: "bi-hourglass-split", badge: waiting || undefined }] : []),
    { id: "units", label: "Laboratories & centres", icon: "bi-building-gear" },
    { id: "reports", label: "Reports", icon: "bi-file-earmark-text" },
  ];
  const tab = tabs.some((t) => t.id === want) ? want! : role === "PRINCIPAL" ? "overview" : tabs[0].id;
  const go = (t: string, extra: Record<string, string> = {}) => setParams({ tab: t, ...extra });
  const open = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", tab); if (id) n.set("open", id); else n.delete("open"); return n; });
  const category = params.get("category") ?? undefined;
  const departments = (service?.departments ?? []).map((d): [string, string] => [d._id, d.name]);
  const table = { options: options!, departments, refresh, onOpen: open, category };
  return (
    <div>
      <PageHeader title="Institutional contributions" subtitle="Work for the institution beyond teaching and research, each with its evidence and verification." />
      {error ? <Empty icon="bi-exclamation-triangle" text={error} /> : !options || !service ? <p className="text-muted" role="status">Loading…</p> : <>
        <Tabs tabs={tabs} activeTab={tab} onChange={(t) => go(t)} aria-label="Contribution sections" />
        <div className="mt-3" role="tabpanel" id={`tabpanel-${tab}`} aria-labelledby={`tab-${tab}`}>
          {tab === "mine" && (
            <Section title="My contributions" subtitle="Including work a colleague recorded with you on it. Only verified contributions count in the appraisal." actions={<Button size="sm" onClick={() => setEditing({ category })}>Record a contribution</Button>}>
              <p className="small text-muted px-3 pt-3 mb-0">Committee membership is recorded under <Link to={ROUTES.COMMITTEES}>Committee service</Link>.</p>
              <ContributionTable {...table} base={{ scope: "mine" }} who={false} empty="Nothing recorded yet." />
            </Section>
          )}
          {tab === "overview" && <OverviewTab go={go} />}
          {tab === "records" && <Section title={role === "HOD" ? "Department institutional activities" : "All contributions"} subtitle="Drafts stay private to their owner."><ContributionTable {...table} base={{ scope: "team" }} who empty="No contributions match." /></Section>}
          {tab === "queue" && <Section title="Waiting for my verification"><ContributionTable {...table} base={{ scope: "team", waiting: "me" }} who empty="Nothing is waiting for you." /></Section>}
          {tab === "units" && <UnitsPanel departments={service.departments} ownDepartment={role === "HOD" ? String((user as { departmentId?: string | { _id: string } } | null)?.departmentId && (typeof user!.departmentId === "object" ? (user!.departmentId as { _id: string })._id : user!.departmentId)) : undefined} canPropose open={params.get("open")} onOpen={open} kind={params.get("kind") ?? undefined} />}
          {tab === "reports" && <ReportPanel keys={["contributions", "labs", "centres"]} mine={!leader} filters={{ departments: role === "HOD" ? [] : departments, categories: options.categories.map((c) => [c.key, c.label]) }} />}
        </div>
        <ContributionDetailModal id={editing || tab === "units" ? null : params.get("open")} onClose={() => open(null)} onChanged={() => setRefresh((n) => n + 1)} onEdit={setEditing} />
        <ContributionEditor target={editing} options={options} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); setRefresh((n) => n + 1); open(id); }} />
      </>}
    </div>
  );
};
export default ContributionsPage;
