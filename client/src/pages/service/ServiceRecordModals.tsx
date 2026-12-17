import React, { useEffect, useState } from "react";
import { Badge, Button, Modal, useToast } from "../../components";
import { human, serviceApi, type Doc, type ServiceDetail, type ServiceOptions, type Timeline } from "../../services/service-records.service";
import { Empty, Field, errorText, fmtDate, isoDay } from "../setup/shared";
import { DecisionBox, DocumentList, Facts, FilePicker, History, Part, PersonPicker, ReasonModal, StatusBadge, Steps } from "./parts";

/** Which details each kind of order asks for; the server decides what is required */
const ORDER = ["orderNumber", "orderDate", "appointingAuthority"];
const FORM: Record<string, string[]> = {
  INITIAL_APPOINTMENT: [...ORDER, "designation", "classification", "appointmentType", "contract", "probationEnd", "payLevel", "reportingOfficer", "workLocation"],
  CONTRACT_RENEWAL: [...ORDER, "contract", "designation", "classification", "payLevel"],
  PROBATION_COMPLETION: ORDER,
  CONFIRMATION: ORDER,
  PROMOTION: [...ORDER, "promotionCategory", "designation", "newDepartment", "payLevel"],
  DESIGNATION_CHANGE: [...ORDER, "designation", "promotionCategory", "payLevel"],
  TRANSFER: [...ORDER, "newDepartment", "leaves", "reportingOfficer", "workLocation"],
  CLASSIFICATION_CHANGE: [...ORDER, "classification", "contract"],
  STATUS_CHANGE: [...ORDER, "newStatus"],
  RESIGNATION: ORDER,
  RETIREMENT: ORDER,
  TERMINATION: ORDER,
  OTHER: [...ORDER, "eventLabel"],
  JOINING: ["reportNumber", "reportingOfficer", "workLocation"],
};
const VALUES = ["orderNumber", "orderDate", "appointingAuthority", "designation", "classification", "appointmentType", "contractStart", "contractEnd", "probationEnd", "payLevel", "promotionCategory", "newDepartmentId", "newStatus", "eventLabel", "reportNumber", "workLocation", "effectiveDate", "remarks", "overlapReason", "reportingOfficerId"] as const;
type V = Partial<Record<(typeof VALUES)[number], string>> & { leavesInstitution?: boolean };

export interface EditorTarget {
  kind: string;
  record?: ServiceDetail;
  /** Joining: the order being joined */
  orderId?: string;
  orderLabel?: string;
  faculty?: { _id: string; name: string };
  /** The person's own joining report */
  self?: boolean;
}

export const ServiceEditor: React.FC<{ target: EditorTarget | null; options: ServiceOptions; onClose: () => void; onSaved: (id: string) => void }> = ({ target, options, onClose, onSaved }) => {
  const toast = useToast();
  const [kind, setKind] = useState("INITIAL_APPOINTMENT");
  const [person, setPerson] = useState<{ _id: string; name: string } | null>(null);
  const [officer, setOfficer] = useState("");
  const [v, setV] = useState<V>({});
  const [files, setFiles] = useState<Doc[]>([]);
  const [id, setId] = useState<string>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [overlap, setOverlap] = useState(false);

  useEffect(() => {
    if (!target) return;
    const r = target.record;
    setKind(target.kind);
    setPerson(target.faculty ?? (r ? { _id: r.facultyId, name: r.facultyName } : null));
    setOfficer(r?.reportingOfficerName ?? "");
    setV(r ? { ...Object.fromEntries(VALUES.map((k) => { const x = r[k]; return [k, x && /Date|Start|End$/.test(k) ? String(x).slice(0, 10) : (x ?? "")]; })), leavesInstitution: r.leavesInstitution } : { effectiveDate: target.kind === "JOINING" ? isoDay(new Date()) : "" });
    setFiles(r?.documents ?? []);
    setId(r?._id);
    setOverlap(Boolean(r?.overlapReason));
    setError("");
  }, [target]);
  if (!target) return null;

  const has = (k: string) => FORM[kind]?.includes(k);
  const set = (k: keyof V) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  const text = (k: keyof V, label: string, o: { type?: string; hint?: string; required?: boolean; max?: number } = {}) => (
    <div className="col-md-6"><Field label={label} htmlFor={`sr-${k}`} required={o.required} hint={o.hint}><input id={`sr-${k}`} type={o.type ?? "text"} maxLength={o.max ?? 120} className="form-control form-control-sm" value={String(v[k] ?? "")} onChange={set(k)} /></Field></div>
  );
  const choice = (k: keyof V, label: string, list: Array<[string, string]>, required = false, hint?: string) => (
    <div className="col-md-6"><Field label={label} htmlFor={`sr-${k}`} required={required} hint={hint}>
      <select id={`sr-${k}`} className="form-select form-select-sm" value={String(v[k] ?? "")} onChange={set(k)}>
        <option value="">Choose…</option>
        {v[k] && !list.some(([x]) => x === v[k]) && <option value={String(v[k])}>{String(v[k])}</option>}
        {list.map(([x, l]) => <option key={x} value={x}>{l}</option>)}
      </select>
    </Field></div>
  );
  const same = (l: string[]) => l.map((x): [string, string] => [x, x]);
  const cls = options.classifications.find((c) => c.code === v.classification);
  const changesOver = !target.record && !target.self && kind !== "JOINING";

  const save = async (submit: boolean) => {
    setBusy(submit ? "submit" : "save");
    setError("");
    try {
      const allowed = new Set([...(FORM[kind] ?? []), "effectiveDate", "remarks", "overlapReason"]);
      if (has("contract")) ["contractStart", "contractEnd"].forEach((k) => allowed.add(k));
      if (has("newDepartment")) allowed.add("newDepartmentId");
      if (has("reportingOfficer")) allowed.add("reportingOfficerId");
      const body = { ...Object.fromEntries(Object.entries(v).filter(([k]) => allowed.has(k))), ...(has("leaves") ? { leavesInstitution: Boolean(v.leavesInstitution) } : {}), documentIds: files.map((f) => f._id) };
      let saved = id;
      if (saved) await serviceApi.update(saved, body);
      else {
        saved = (await serviceApi.create({ ...body, kind, ...(target.self ? {} : { facultyId: person?._id }), orderId: target.orderId }))._id;
        // If submitting then fails, saving again must change this draft and not add another
        setId(saved);
      }
      if (submit) await serviceApi.submit(saved);
      toast.addToast(submit ? "Sent for approval" : "Draft saved", "success");
      onSaved(saved);
    } catch (e) {
      if ((e as { response?: { data?: { code?: string } } }).response?.data?.code === "OVERLAP_NEEDS_REASON") setOverlap(true);
      setError(errorText(e));
    } finally {
      setBusy("");
    }
  };
  const ready = Boolean(v.effectiveDate) && (target.self || person);
  return (
    <Modal
      isOpen onClose={onClose} size="lg" closeOnBackdrop={false}
      title={target.record ? `Edit: ${target.record.label}` : kind === "JOINING" ? "Joining report" : "New service order"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="secondary" loading={busy === "save"} disabled={!ready || !!busy} onClick={() => save(false)}>Save draft</Button><Button loading={busy === "submit"} disabled={!ready || !!busy} onClick={() => save(true)}>Save and submit</Button></>}
    >
      {error && <p className="small alert alert-danger py-2" role="alert">{error}</p>}
      {kind === "JOINING" && target.orderLabel && <p className="small alert alert-secondary py-2">Joining under {target.orderLabel}.</p>}
      <div className="row g-2">
        {changesOver && (
          <div className="col-md-6"><Field label="Kind of order" htmlFor="sr-kind" required>
            <select id="sr-kind" className="form-select form-select-sm" value={kind} onChange={(e) => setKind(e.target.value)} disabled={!!id}>
              {options.kinds.filter((k) => k.code !== "JOINING").map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}
            </select>
          </Field></div>
        )}
        {!target.self && <div className="col-md-6"><PersonPicker label="Faculty member" required search={(q) => serviceApi.people(q, "faculty")} picked={person?.name} onPick={setPerson} onClear={id || target.faculty ? undefined : () => setPerson(null)} /></div>}
        {text("effectiveDate", kind === "JOINING" ? "Date of joining" : "Effective from", { type: "date", required: true })}
        {has("eventLabel") && choice("eventLabel", "Event", same(options.policy.eventTypes), true, "The institution's own event types, set under Approval steps.")}
        {has("orderNumber") && text("orderNumber", "Order number", { required: true })}
        {has("orderDate") && text("orderDate", "Order date", { type: "date" })}
        {has("reportNumber") && text("reportNumber", "Joining report number")}
        {has("promotionCategory") && choice("promotionCategory", "Category", same(options.policy.promotionCategories), kind === "PROMOTION")}
        {has("designation") && choice("designation", kind === "INITIAL_APPOINTMENT" ? "Designation" : "New designation", same(options.designations), kind !== "CONTRACT_RENEWAL")}
        {has("classification") && choice("classification", "Classification", options.classifications.map((c) => [c.code, c.name]), kind !== "CONTRACT_RENEWAL")}
        {has("appointmentType") && choice("appointmentType", "Type of appointment", same(options.policy.appointmentTypes))}
        {has("newDepartment") && choice("newDepartmentId", "New department", options.departments.map((d) => [d._id, d.name]), kind === "TRANSFER" && !v.leavesInstitution, kind === "PROMOTION" ? "Only if the department changes too." : undefined)}
        {has("contract") && text("contractStart", "Contract starts", { type: "date", required: kind === "CONTRACT_RENEWAL" || cls?.contractual })}
        {has("contract") && text("contractEnd", "Contract ends", { type: "date", required: kind === "CONTRACT_RENEWAL" || cls?.contractual })}
        {has("probationEnd") && text("probationEnd", "Probation until", { type: "date", hint: "Probation ends only with a completion or confirmation order." })}
        {has("newStatus") && choice("newStatus", "New employment status", options.settableStatuses.map((s) => [s, human(s)]), true)}
        {has("payLevel") && options.policy.recordPayLevel && text("payLevel", "Pay level", { max: 40, hint: "The level only, never an amount." })}
        {has("appointingAuthority") && text("appointingAuthority", "Appointing authority", { max: 200 })}
        {has("workLocation") && text("workLocation", "Place of work", { max: 200 })}
        {has("reportingOfficer") && !target.self && <div className="col-md-6"><PersonPicker label="Reporting officer" search={(q) => serviceApi.people(q, "officer")} picked={officer} onPick={(p) => { setOfficer(p.name); setV((x) => ({ ...x, reportingOfficerId: p._id })); }} onClear={() => { setOfficer(""); setV((x) => ({ ...x, reportingOfficerId: "" })); }} /></div>}
        {has("leaves") && (
          <div className="col-12"><div className="form-check mb-3"><input id="sr-leaves" type="checkbox" className="form-check-input" checked={Boolean(v.leavesInstitution)} onChange={(e) => setV((x) => ({ ...x, leavesInstitution: e.target.checked }))} /><label className="form-check-label small" htmlFor="sr-leaves">Transferred out: service at this institution ends</label></div></div>
        )}
        <div className="col-12"><Field label="Remarks" htmlFor="sr-remarks"><textarea id="sr-remarks" rows={2} maxLength={2000} className="form-control form-control-sm" value={v.remarks ?? ""} onChange={set("remarks")} /></Field></div>
        {overlap && <div className="col-12"><Field label="Why the overlap is permitted" htmlFor="sr-overlap" required hint="Kept with the record."><textarea id="sr-overlap" rows={2} maxLength={500} className="form-control form-control-sm" value={v.overlapReason ?? ""} onChange={set("overlapReason")} /></Field></div>}
      </div>
      <FilePicker files={files} onChange={setFiles} entity="SERVICE_RECORD" title={kind === "JOINING" ? "Joining report" : "Service order"} hint={`${options.policy.documentRequired ? "Required before submitting. " : ""}Uploading a file does not change anyone's status; the approval does.`} />
    </Modal>
  );
};

export const ServiceDetailModal: React.FC<{ id: string | null; options: ServiceOptions; mine?: boolean; onClose: () => void; onChanged: () => void; onEdit: (t: EditorTarget) => void; onOpen: (id: string) => void; onTimeline?: (facultyId: string) => void }> = ({ id, options, mine, onClose, onChanged, onEdit, onOpen, onTimeline }) => {
  const toast = useToast();
  const [r, setR] = useState<ServiceDetail | null>(null);
  const [error, setError] = useState("");
  const [ask, setAsk] = useState<React.ComponentProps<typeof ReasonModal>["ask"]>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    setR(null);
    setError("");
    if (id) serviceApi.get(id).then((x) => live && setR(x), (e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [id, again]);
  if (!id) return null;
  const done = (m: string) => {
    toast.addToast(m, "success");
    onChanged();
    setAgain((n) => n + 1);
  };
  const className = (c?: string) => options.classifications.find((x) => x.code === c)?.name ?? c;
  return (
    <>
      <Modal
        isOpen={!ask} onClose={onClose} size="lg" title={r ? `${r.label}: ${r.facultyName}` : "Service record"}
        footer={r && (
          <>
            {onTimeline && <Button variant="ghost" onClick={() => onTimeline(r.facultyId)}>Service history</Button>}
            {r.canCancel && <Button variant="secondary" onClick={() => setAsk({ title: "Cancel this record", text: r.status === "APPROVED" ? "The record stays in the history as cancelled, and the profile is worked out again without it." : "The record stays in the history as cancelled.", confirm: "Cancel record", run: async (reason) => { await serviceApi.cancel(r._id, reason); done("Record cancelled"); } })}>Cancel record</Button>}
            {r.canRevise && <Button variant="secondary" onClick={() => setAsk({ title: "Correct an approved record", text: "This makes a new version to edit and submit. The approved version stays in force until the new one is approved, and is kept afterwards.", confirm: "Start correction", run: async (reason) => { const n = await serviceApi.correct(r._id, reason); onChanged(); onEdit({ kind: n.kind, record: await serviceApi.get(n._id) }); } })}>Correct</Button>}
            {r.canEdit && <Button onClick={() => onEdit({ kind: r.kind, record: r, self: mine && r.kind === "JOINING" })}>Edit</Button>}
            {r.canJoin && <Button onClick={() => onEdit({ kind: "JOINING", orderId: r._id, orderLabel: `order ${r.orderNumber ?? ""}`, self: mine, faculty: { _id: r.facultyId, name: r.facultyName } })}>Report joining</Button>}
          </>
        )}
      >
        {error ? <p className="text-danger mb-0" role="alert">{error}</p> : !r ? <p className="text-muted mb-0" role="status">Loading…</p> : (
          <>
            <p className="mb-2"><StatusBadge status={r.status} /> <span className="small text-muted">{r.employeeId} · {r.departments[r.departmentId]}{r.version > 1 ? ` · version ${r.version}` : ""} · entered by {r.createdByName}{r.source === "HRMS" ? " (from the HRMS)" : r.source === "MIGRATION" ? " (not verified)" : ""}</span></p>
            <Facts items={[
              ["Effective from", fmtDate(r.effectiveDate)],
              ["Order", [r.orderNumber, r.orderDate && `dated ${fmtDate(r.orderDate)}`].filter(Boolean).join(", ")],
              ["Joining under", r.order && <button type="button" className="btn btn-link btn-sm p-0" onClick={() => onOpen(r.order!._id)}>{human(r.order.kind)} {r.order.orderNumber}</button>],
              ["Report number", r.reportNumber],
              ["Category", r.promotionCategory],
              ["Designation", r.previousDesignation && r.designation ? `${r.previousDesignation} → ${r.designation}` : r.designation],
              ["Department", r.newDepartmentId && `${r.departments[r.previousDepartmentId ?? ""] ?? ""} → ${r.departments[r.newDepartmentId] ?? ""}`],
              ["Classification", className(r.classification)],
              ["Type of appointment", r.appointmentType],
              ["Contract", (r.contractStart || r.contractEnd) && `${fmtDate(r.contractStart)} to ${fmtDate(r.contractEnd)}`],
              ["Probation until", r.probationEnd && fmtDate(r.probationEnd)],
              ["New status", human(r.newStatus)],
              ["Leaves the institution", r.leavesInstitution && "Yes"],
              ["Pay level", r.payLevel],
              ["Appointing authority", r.appointingAuthority],
              ["Reporting officer", r.reportingOfficerName],
              ["Place of work", r.workLocation],
              ["Remarks", r.remarks],
              ["Overlap permitted because", r.overlapReason],
              ["Joining report", r.joining && <button type="button" className="btn btn-link btn-sm p-0" onClick={() => onOpen(r.joining!._id)}>{human(r.joining.status)}, {fmtDate(r.joining.effectiveDate)}</button>],
            ]} />
            <Part title="Files"><DocumentList documents={r.documents} /></Part>
            {r.source !== "HRMS" && <Part title="Approval"><Steps steps={r.steps} /></Part>}
            {r.canDecide && <DecisionBox onDecide={async (a, c) => { await serviceApi.decide(r._id, a, c); done(a === "APPROVE" ? "Approved" : a === "RETURN" ? "Returned for correction" : "Rejected"); }} />}
            {r.versions.length > 1 && <Part title="Versions"><ul className="small ps-3 mb-0">{r.versions.map((x) => <li key={x._id}>{x._id === r._id ? `Version ${x.version} (this one)` : <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => onOpen(x._id)}>Version {x.version}</button>}: {human(x.status)}{x.approvedAt ? `, approved ${fmtDate(x.approvedAt)}` : ""}</li>)}</ul></Part>}
            <Part title="History"><History events={r.history} /></Part>
          </>
        )}
      </Modal>
      <ReasonModal ask={ask} onClose={() => setAsk(null)} />
    </>
  );
};

/** One person's service at the institution, in date order */
export const TimelineView: React.FC<{ facultyId?: string; refresh?: number; onOpen: (id: string) => void }> = ({ facultyId, refresh, onOpen }) => {
  const [t, setT] = useState<Timeline | null | undefined>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    serviceApi.timeline(facultyId).then((x) => live && setT(x), (e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [facultyId, refresh]);
  if (error) return <Empty icon="bi-exclamation-triangle" text={error} />;
  if (t === undefined) return <p className="text-muted p-3 mb-0" role="status">Loading…</p>;
  if (!t) return <Empty icon="bi-person-badge" text="Your account has no faculty profile, so it has no service record." />;
  const e = t.employment;
  return (
    <div className="p-3">
      <Facts items={[
        ["Designation", t.faculty.designation],
        ["Department", t.faculty.department],
        ["Classification", t.faculty.classification ?? "Not classified"],
        ["Employment status", e.status ? human(e.status) : "Not recorded"],
        ["Joined", e.joiningDate ? fmtDate(e.joiningDate) : e.profileJoiningDate ? `${fmtDate(e.profileJoiningDate)} (profile entry, not confirmed by an order)` : undefined],
        ["Contract", (e.contractStart || e.contractEnd) && `${fmtDate(e.contractStart)} to ${fmtDate(e.contractEnd)}`],
        ["Probation until", e.status === "ON_PROBATION" && e.probationEnd ? fmtDate(e.probationEnd) : undefined],
        ["Place of work", e.workLocation],
      ]} />
      {t.pending.length > 0 && (
        <Part title="Waiting">
          <ul className="small ps-3 mb-0">{t.pending.map((p) => <li key={p._id}><button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => onOpen(p._id)}>{p.label}{p.orderNumber ? ` (${p.orderNumber})` : ""}</button> <StatusBadge status={p.status} /></li>)}</ul>
        </Part>
      )}
      <Part title="Service history">
        {!t.events.length ? <p className="small text-muted mb-0">No approved service records yet.</p> : (
          <ol className="list-unstyled mb-0">
            {[...t.events].reverse().map((x) => (
              <li key={x._id} className="border-start border-2 ps-3 pb-3 position-relative">
                <div className="small text-muted">{fmtDate(x.effectiveDate)}</div>
                <div><button type="button" className="btn btn-link p-0 fw-semibold text-start" onClick={() => onOpen(x._id)}>{x.label}</button> {x.pendingEffect && <Badge variant="info">{+new Date(x.effectiveDate) > Date.now() ? "Not in force yet" : "Awaiting joining"}</Badge>}</div>
                <div className="small">{[x.previousDesignation && x.designation ? `${x.previousDesignation} → ${x.designation}` : x.designation, x.department && `${x.previousDepartment ?? ""} → ${x.department}`, x.classification, human(x.status)].filter(Boolean).join(" · ")}</div>
                <div className="small text-muted">{[x.orderNumber && `Order ${x.orderNumber}`, x.documents ? `${x.documents} ${x.documents === 1 ? "file" : "files"}` : "no file", x.approvedBy && `approved by ${x.approvedBy}`, x.source === "HRMS" && "from the HRMS"].filter(Boolean).join(" · ")}</div>
              </li>
            ))}
          </ol>
        )}
      </Part>
      {t.classifications.length > 0 && (
        <Part title="Classification periods">
          <div className="table-responsive"><table className="table-custom w-100 mb-0"><thead><tr><th scope="col">Classification</th><th scope="col">From</th><th scope="col">To</th><th scope="col">Order</th></tr></thead>
            <tbody>{t.classifications.map((c) => <tr key={c.recordId}><td>{c.name}</td><td>{fmtDate(c.from)}</td><td>{c.to ? fmtDate(c.to) : c.contractEnd ? `current, contract to ${fmtDate(c.contractEnd)}` : "current"}</td><td>{c.orderNumber}</td></tr>)}</tbody></table></div>
        </Part>
      )}
    </div>
  );
};
