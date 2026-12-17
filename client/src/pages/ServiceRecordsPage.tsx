import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, Modal, PageHeader, Tabs, useToast } from "../components";
import { useAuthStore } from "../stores/authStore";
import { human, serviceApi, serviceReportApi, type Classification, type Overview, type Params, type ServiceOptions, type ServicePolicy, type ServiceRecord, type Step } from "../services/service-records.service";
import { Empty, Field, Section, errorText, fmtDate } from "./setup/shared";
import { DataTable, Pick, ReportPanel, SearchBox, StatusBadge, usePaged, type Column } from "./service/parts";
import { ServiceDetailModal, ServiceEditor, TimelineView, type EditorTarget } from "./service/ServiceRecordModals";

const columns = (who: boolean, o: ServiceOptions): Column<ServiceRecord>[] => [
  ...(who ? [{ key: "who", label: "Faculty member", sort: "facultyName", cell: (r: ServiceRecord) => <><div className="fw-semibold">{r.facultyName}</div><div className="small text-muted">{r.employeeId} · {o.departments.find((d) => d._id === r.departmentId)?.name}</div></> }] : []),
  { key: "kind", label: "Event", cell: (r) => <><div>{r.label}</div><div className="small text-muted">{[r.designation, r.promotionCategory].filter(Boolean).join(" · ")}</div></> },
  { key: "order", label: "Order", sort: "orderNumber", cell: (r) => r.orderNumber ?? r.reportNumber ?? "—" },
  { key: "from", label: "Effective from", sort: "effectiveDate", cell: (r) => <span className="text-nowrap">{fmtDate(r.effectiveDate)}</span> },
  { key: "status", label: "Status", sort: "status", cell: (r) => <><StatusBadge status={r.status} />{r.waitingFor && <div className="small text-muted">{r.waitingFor}</div>}</> },
];

const RecordsTable: React.FC<{ base: Params; who: boolean; options: ServiceOptions; refresh: number; onOpen: (id: string) => void; empty: string; group?: string; onGroup?: (g: string) => void }> = ({ base, who, options, refresh, onOpen, empty, group, onGroup }) => {
  const [p, setP] = useState<Params>({ sort: "effectiveDate", dir: "desc", page: 1, limit: 20 });
  const state = usePaged(serviceApi.list, { ...base, ...p, ...(onGroup ? { group } : {}) });
  const { reload } = state;
  useEffect(() => {
    if (refresh) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);
  const set = (k: string) => (v: string) => setP((x) => ({ ...x, [k]: v, page: 1 }));
  return (
    <>
      {who && (
        <div className="d-flex flex-wrap gap-2 p-3 border-bottom">
          <SearchBox label="Name, employee ID or order" value={String(p.search ?? "")} onChange={set("search")} />
          {onGroup && <Pick label="Kind of record" value={group ?? "all"} onChange={(g) => { onGroup(g); setP((x) => ({ ...x, page: 1 })); }} options={[["all", "Every kind"], ["appointments", "Appointments and renewals"], ["joining", "Joining reports"], ["promotions", "Promotions, changes, transfers"], ["other", "Other service events"]]} />}
          {!base.waiting && <Pick label="Status" all="Every status" value={String(p.status ?? "")} onChange={set("status")} options={["DRAFT", "SUBMITTED", "UNDER_REVIEW", "RETURNED_FOR_CORRECTION", "APPROVED", "REJECTED", "CANCELLED", "SUPERSEDED"].map((s) => [s, s === "SUPERSEDED" ? "Replaced versions" : human(s)])} />}
          <Pick label="Department" all="All departments" value={String(p.departmentId ?? "")} onChange={set("departmentId")} options={options.departments.map((d) => [d._id, d.name])} />
        </div>
      )}
      <DataTable columns={columns(who, options)} state={state} params={p} setParams={setP} empty={empty} icon="bi-file-earmark-person" actions={(r) => <Button size="sm" variant="secondary" aria-label={`Open ${r.label} of ${r.facultyName}`} onClick={() => onOpen(r._id)}>{r.canDecide ? "Review" : "Open"}</Button>} />
    </>
  );
};

const Counts: React.FC<{ title: string; rows: Array<{ name: string; count: number }> }> = ({ title, rows }) => (
  <div className="col-md-6"><h3 className="h6 fw-bold">{title}</h3>
    <table className="table table-sm small mb-3"><tbody>{rows.map((r) => <tr key={r.name}><th scope="row" className="fw-normal">{r.name}</th><td className="text-end">{r.count}</td></tr>)}</tbody></table>
  </div>
);
const OverviewTab: React.FC<{ go: (tab: string, group?: string) => void }> = ({ go }) => {
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    serviceReportApi.overview().then(setO, (e) => setError(errorText(e)));
  }, []);
  if (error) return <Empty icon="bi-exclamation-triangle" text={error} />;
  if (!o) return <p className="text-muted" role="status">Loading…</p>;
  return (
    <Section title={`Faculty strength: ${o.strength}`} subtitle={`${o.scopeName}, today. People who have left are not counted.`}>
      <div className="p-3">
        <div className="row"><Counts title="By classification" rows={o.byClassification} /><Counts title="By employment status" rows={o.byStatus} /></div>
        <ul className="small ps-3 mb-0">
          <li><button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => go("reports")}>{o.awaitingJoining} appointed and still to join</button></li>
          <li>{o.promotionsThisYear} {o.promotionsThisYear === 1 ? "promotion" : "promotions"} in {o.academicYear}</li>
          <li>{o.withoutRecord} without an approved service record; their details come from the profile</li>
          <li>{o.contractsEnding.length === 0 ? "No contract ends in the next 90 days" : `${o.contractsEnding.length} ${o.contractsEnding.length === 1 ? "contract ends" : "contracts end"} within 90 days or already ended: ${o.contractsEnding.slice(0, 10).map((c) => `${c.name} (${fmtDate(c.contractEnd)})`).join(", ")}${o.contractsEnding.length > 10 ? "…" : ""}`}</li>
        </ul>
      </div>
    </Section>
  );
};

const ClassificationsTab: React.FC<{ canEdit: boolean; isAdmin: boolean; onChanged: () => void }> = ({ canEdit, isAdmin, onChanged }) => {
  const toast = useToast();
  const [rows, setRows] = useState<Classification[] | null>(null);
  const [edit, setEdit] = useState<(Partial<Classification> & { isNew?: boolean }) | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => serviceApi.classifications().then(setRows, (e) => setError(errorText(e))), []);
  useEffect(() => {
    load();
  }, [load]);
  const standard = async () => {
    try {
      toast.addToast((await serviceApi.loadStandardClassifications()) ?? "Added", "success");
      await load();
      onChanged();
    } catch (e) {
      toast.addToast(errorText(e), "error");
    }
  };
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    setError("");
    try {
      setRows(await serviceApi.saveClassification({ code: edit.code, name: edit.name, description: edit.description, fullTime: edit.fullTime ?? true, contractual: edit.contractual ?? false, appointmentType: edit.appointmentType, isActive: edit.isActive ?? true }));
      setEdit(null);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Faculty classifications" subtitle="The institution's own list. A person's classification changes only through an approved order, and earlier periods are kept." actions={canEdit && <>{isAdmin && <Button size="sm" variant="secondary" onClick={standard}>Add the usual ones</Button>}<Button size="sm" onClick={() => { setError(""); setEdit({ isNew: true, fullTime: true, isActive: true }); }}>Add classification</Button></>}>
      {!rows ? <p className="text-muted p-3 mb-0">{error || "Loading…"}</p> : !rows.length ? <Empty icon="bi-person-vcard" text="No classifications yet. Add them before recording appointments." /> : (
        <div className="table-responsive"><table className="table-custom w-100 mb-0">
          <thead><tr><th scope="col">Name</th><th scope="col">Employment</th><th scope="col" className="text-end">Faculty</th><th scope="col">In use</th>{canEdit && <th scope="col"><span className="visually-hidden">Actions</span></th>}</tr></thead>
          <tbody>{rows.map((c) => <tr key={c._id}><td><div className="fw-semibold">{c.name}</div><div className="small text-muted">{c.code}{c.description ? ` · ${c.description}` : ""}</div></td><td>{c.fullTime ? "Full-time" : "Part-time"}{c.contractual ? ", contract dates required" : ""}</td><td className="text-end">{c.faculty}</td><td>{c.isActive ? "Yes" : "No"}</td>{canEdit && <td className="text-end"><Button size="sm" variant="secondary" aria-label={`Edit ${c.name}`} onClick={() => { setError(""); setEdit(c); }}>Edit</Button></td>}</tr>)}</tbody>
        </table></div>
      )}
      <Modal isOpen={!!edit} onClose={() => setEdit(null)} title={edit?.isNew ? "Add classification" : `Edit ${edit?.name ?? ""}`} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} disabled={!edit?.name || !edit?.code} onClick={save}>Save</Button></>}>
        {edit && <>
          {error && <p className="small alert alert-danger py-2" role="alert">{error}</p>}
          <Field label="Name" htmlFor="cl-name" required><input id="cl-name" maxLength={80} className="form-control form-control-sm" value={edit.name ?? ""} onChange={(e) => setEdit({ ...edit, name: e.target.value, ...(edit.isNew ? { code: e.target.value.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^[_\d]+|_$/g, "").slice(0, 40) } : {}) })} /></Field>
          <Field label="Code" htmlFor="cl-code" hint="Used in imports; it cannot be changed later."><input id="cl-code" className="form-control form-control-sm" value={edit.code ?? ""} disabled={!edit.isNew} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} /></Field>
          <Field label="Description" htmlFor="cl-desc"><input id="cl-desc" maxLength={300} className="form-control form-control-sm" value={edit.description ?? ""} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
          {([["fullTime", "Full-time"], ["contractual", "Contract start and end dates are required"], ["isActive", "Can be chosen for new orders"]] as const).map(([k, l]) => <div className="form-check" key={k}><input id={`cl-${k}`} type="checkbox" className="form-check-input" checked={Boolean(edit[k])} onChange={(e) => setEdit({ ...edit, [k]: e.target.checked })} /><label className="form-check-label small" htmlFor={`cl-${k}`}>{l}</label></div>)}
        </>}
      </Modal>
    </Section>
  );
};

const ROLES = ["HOD", "DEAN", "PRINCIPAL", "ADMIN"];
const StepsEditor: React.FC<{ title: string; hint: string; steps: Step[]; onChange: (s: Step[]) => void }> = ({ title, hint, steps, onChange }) => {
  const put = (i: number, s: Partial<Step>) => onChange(steps.map((x, j) => (j === i ? { ...x, ...s } : x)));
  return (
    <fieldset className="mb-4"><legend className="h6 fw-bold mb-1">{title}</legend><p className="form-text mt-0">{hint}</p>
      {steps.map((s, i) => (
        <div key={i} className="d-flex flex-wrap align-items-center gap-3 mb-2">
          <span className="small text-muted">{i + 1}.</span>
          <input className="form-control form-control-sm" style={{ maxWidth: 260 }} aria-label={`${title}, step ${i + 1} name`} value={s.label} maxLength={80} onChange={(e) => put(i, { label: e.target.value })} />
          {ROLES.map((r) => <label key={r} className="small d-flex gap-1 align-items-center mb-0"><input type="checkbox" checked={s.roles.includes(r)} onChange={(e) => put(i, { roles: e.target.checked ? [...s.roles, r] : s.roles.filter((x) => x !== r) })} />{r === "HOD" ? "HOD" : human(r)}</label>)}
          {steps.length > 1 && <Button size="sm" variant="ghost" aria-label={`Remove step ${i + 1}`} onClick={() => onChange(steps.filter((_, j) => j !== i))}>Remove</Button>}
        </div>
      ))}
      {steps.length < 4 && <Button size="sm" variant="secondary" onClick={() => onChange([...steps, { label: "", roles: [] }])}>Add step</Button>}
    </fieldset>
  );
};
const PolicyTab: React.FC<{ policy: ServicePolicy; onSaved: () => void }> = ({ policy, onSaved }) => {
  const toast = useToast();
  const [p, setP] = useState(policy);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const list = (k: "promotionCategories" | "appointmentTypes" | "eventTypes", label: string) => <div className="col-md-4"><Field label={label} htmlFor={`po-${k}`} hint="One on each line"><textarea id={`po-${k}`} rows={5} className="form-control form-control-sm" value={p[k].join("\n")} onChange={(e) => setP({ ...p, [k]: e.target.value.split("\n") })} /></Field></div>;
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const trim = (l: string[]) => l.map((x) => x.trim()).filter(Boolean);
      const steps = (l: Step[]) => l.map(({ label, roles }) => ({ label, roles }));
      const keep = { orderSteps: steps(p.orderSteps), joiningSteps: steps(p.joiningSteps), contributionSteps: steps(p.contributionSteps), joiningRequired: p.joiningRequired, documentRequired: p.documentRequired, recordPayLevel: p.recordPayLevel, promotionCategories: trim(p.promotionCategories), appointmentTypes: trim(p.appointmentTypes), eventTypes: trim(p.eventTypes) };
      setP(await serviceApi.savePolicy(keep));
      toast.addToast("Approval steps and rules saved", "success");
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Approval steps and rules" subtitle="A step is taken by anyone with one of its roles. Nobody approves their own record, a record they entered, or the same record twice.">
      <div className="p-3">
        <StepsEditor title="Service orders" hint="Appointments, promotions, transfers and other orders." steps={p.orderSteps} onChange={(orderSteps) => setP({ ...p, orderSteps })} />
        <StepsEditor title="Joining reports" hint="The named reporting officer may also take the first of several steps." steps={p.joiningSteps} onChange={(joiningSteps) => setP({ ...p, joiningSteps })} />
        <StepsEditor title="Institutional contributions" hint="A delegate may stand in for the HOD." steps={p.contributionSteps} onChange={(contributionSteps) => setP({ ...p, contributionSteps })} />
        <div className="mb-3">{([["joiningRequired", "An appointment takes effect only once its joining report is approved"], ["documentRequired", "The order or report must be attached before submitting"], ["recordPayLevel", "Record the pay level (never an amount). Only the administrator, the Principal and the person see it"]] as const).map(([k, l]) => <div className="form-check" key={k}><input id={`po-${k}`} type="checkbox" className="form-check-input" checked={p[k]} onChange={(e) => setP({ ...p, [k]: e.target.checked })} /><label className="form-check-label small" htmlFor={`po-${k}`}>{l}</label></div>)}</div>
        <div className="row g-2">{list("promotionCategories", "Promotion categories")}{list("appointmentTypes", "Types of appointment")}{list("eventTypes", "The institution's own events")}</div>
        {error && <p className="small text-danger" role="alert">{error}</p>}
        <Button loading={busy} onClick={save}>Save</Button>
      </div>
    </Section>
  );
};

const REPORTS = ["strength", "classification", "appointments", "joining", "promotions", "service"];
const ServiceRecordsPage: React.FC = () => {
  const role = useAuthStore((s) => s.user?.role ?? "FACULTY");
  const [params, setParams] = useSearchParams();
  const [options, setOptions] = useState<ServiceOptions | null>(null);
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState<EditorTarget | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const loadOptions = useCallback(() => serviceApi.options().then(setOptions, (e) => setError(errorText(e))), []);
  useEffect(() => {
    loadOptions();
  }, [loadOptions]);
  useEffect(() => {
    serviceApi.list({ scope: "team", waiting: "me", limit: 1 }).then((r) => setWaiting(r.total), () => undefined);
  }, [refresh]);

  const leader = role !== "FACULTY";
  const want = params.get("tab");
  const tabs = [
    ...(role !== "ADMIN" ? [{ id: "mine", label: "My appointment & service", icon: "bi-person-vcard" }] : []),
    ...(leader ? [{ id: "overview", label: "Overview", icon: "bi-people" }, { id: "records", label: role === "HOD" ? "Department records" : "Service records", icon: "bi-folder2-open" }] : []),
    ...(leader || waiting || want === "queue" ? [{ id: "queue", label: "Waiting for me", icon: "bi-hourglass-split", badge: waiting || undefined }] : []),
    ...(leader ? [{ id: "classifications", label: "Classifications", icon: "bi-tags" }] : []),
    { id: "reports", label: "Reports", icon: "bi-file-earmark-text" },
    ...(options?.canConfigure ? [{ id: "policy", label: "Approval steps", icon: "bi-sliders" }] : []),
  ];
  const tab = tabs.some((t) => t.id === want) ? want! : want === "policy" && !options ? "policy" : role === "PRINCIPAL" ? "overview" : tabs[0].id;
  const go = (t: string, group?: string) => setParams({ tab: t, ...(group ? { group } : {}) });
  const open = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", tab); if (id) n.set("open", id); else n.delete("open"); return n; });
  const changed = () => setRefresh((n) => n + 1);
  const group = params.get("group") ?? "all";

  return (
    <div>
      <PageHeader title="Appointment & service" subtitle="Appointments, joining, promotions and the official service history, each with its order and approvals." />
      {error ? <Empty icon="bi-exclamation-triangle" text={error} /> : !options ? <p className="text-muted" role="status">Loading…</p> : (
        <>
          <Tabs tabs={tabs} activeTab={tab} onChange={(t) => go(t)} aria-label="Service record sections" />
          <div className="mt-3" role="tabpanel" id={`tabpanel-${tab}`} aria-labelledby={`tab-${tab}`}>
            {tab === "mine" && <>
              <Section title="My service" subtitle="Orders are recorded by the institution. Open an approved appointment, promotion or transfer to report your joining."><TimelineView refresh={refresh} onOpen={open} /></Section>
              <Section title="My records"><RecordsTable base={{ scope: "mine" }} who={false} options={options} refresh={refresh} onOpen={open} empty="No orders or reports are recorded for you yet." /></Section>
            </>}
            {tab === "overview" && <OverviewTab go={go} />}
            {tab === "records" && (
              <Section title={role === "HOD" ? "Department faculty service records" : "Service records"} actions={options.canManage && <Button size="sm" onClick={() => setEditing({ kind: group === "promotions" ? "PROMOTION" : "INITIAL_APPOINTMENT" })}>Record an order</Button>}>
                <RecordsTable base={{ scope: "team" }} who options={options} refresh={refresh} onOpen={open} empty="No records match." group={group} onGroup={(g) => go("records", g)} />
              </Section>
            )}
            {tab === "queue" && <Section title="Waiting for my decision"><RecordsTable base={{ scope: "team", waiting: "me" }} who options={options} refresh={refresh} onOpen={open} empty="Nothing is waiting for you." /></Section>}
            {tab === "classifications" && <ClassificationsTab canEdit={options.canConfigure} isAdmin={role === "ADMIN"} onChanged={loadOptions} />}
            {tab === "reports" && <ReportPanel keys={leader ? REPORTS : ["service", "appointments", "promotions"]} mine={!leader} filters={{ departments: role === "HOD" ? [] : options.departments.map((d) => [d._id, d.name]), designations: options.designations, classifications: options.classifications.map((c) => [c.code, c.name]) }} />}
            {tab === "policy" && <PolicyTab policy={options.policy} onSaved={loadOptions} />}
          </div>
          <ServiceDetailModal id={editing || history ? null : params.get("open")} options={options} mine={tab === "mine"} onClose={() => open(null)} onChanged={changed} onEdit={setEditing} onOpen={open} onTimeline={leader ? setHistory : undefined} />
          <ServiceEditor target={editing} options={options} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); changed(); open(id); }} />
          <Modal isOpen={!!history} onClose={() => setHistory(null)} title="Service history" size="lg">{history && <TimelineView facultyId={history} onOpen={(id) => { setHistory(null); open(id); }} />}</Modal>
        </>
      )}
    </div>
  );
};
export default ServiceRecordsPage;
