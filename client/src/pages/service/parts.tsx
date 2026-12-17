import React, { useEffect, useId, useRef, useState } from "react";
import { Badge, Button, Modal, Pagination, useToast } from "../../components";
import { DocumentPreviewModal } from "../../components/DocumentPreviewModal";
import { documentService } from "../../services/document.service";
import { useAcademicYears } from "../../hooks/useAcademicYears";
import type { DocumentItem } from "../../types/document";
import { STATUS, human, serviceReportApi, type Doc, type HistoryEvent, type Paged, type Params, type ServiceReport, type Step } from "../../services/service-records.service";
import { Empty, Field, Section, errorText, fmtDate } from "../setup/shared";

/** Parts shared by the service record, contribution and ERP screens */

export const StatusBadge: React.FC<{ status: string }> = ({ status }) => <Badge variant={STATUS[status]?.variant ?? "neutral"}>{STATUS[status]?.label ?? human(status)}</Badge>;

/** Loads a page of results; only the answer to the newest question is shown */
export function usePaged<T>(load: (p: Params) => Promise<Paged<T>>, params: Params) {
  const [data, setData] = useState<Paged<T> | null>(null);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  const key = JSON.stringify(params);
  const fn = useRef(load);
  fn.current = load;
  useEffect(() => {
    let live = true;
    setError("");
    fn.current(JSON.parse(key)).then(
      (d) => live && setData(d),
      (e) => live && (setData(null), setError(errorText(e))),
    );
    return () => {
      live = false;
    };
  }, [key, again]);
  return { data, error, reload: () => setAgain((n) => n + 1) };
}

export interface Column<T> { key: string; label: string; sort?: string; cell: (r: T) => React.ReactNode }
/** A sortable, paged table; on a phone each row scrolls sideways inside its own frame */
export function DataTable<T extends { _id: string }>({ columns, state, params, setParams, empty, icon, actions }: {
  columns: Column<T>[];
  state: ReturnType<typeof usePaged<T>>;
  params: Params;
  setParams: (p: Params) => void;
  empty: string;
  icon: string;
  actions: (r: T) => React.ReactNode;
}) {
  const { data, error } = state;
  if (error) return <Empty icon="bi-exclamation-triangle" text={error}><Button size="sm" variant="secondary" onClick={state.reload}>Try again</Button></Empty>;
  if (!data) return <p className="text-muted p-3 mb-0" role="status">Loading…</p>;
  if (!data.items.length) return <Empty icon={icon} text={empty} />;
  const dir = params.dir === "asc" ? "asc" : "desc";
  return (
    <>
      <div className="table-responsive">
        <table className="table-custom w-100 mb-0" style={{ minWidth: 640 }}>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col" aria-sort={c.sort && params.sort === c.sort ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                  {c.sort ? (
                    <button type="button" className="btn btn-link btn-sm p-0 text-reset text-decoration-none fw-semibold" onClick={() => setParams({ ...params, sort: c.sort, dir: params.sort === c.sort && dir === "asc" ? "desc" : "asc", page: 1 })}>
                      {c.label} <i className={`bi ${params.sort === c.sort ? (dir === "asc" ? "bi-caret-up-fill" : "bi-caret-down-fill") : "bi-chevron-expand"} small`} aria-hidden />
                    </button>
                  ) : c.label}
                </th>
              ))}
              <th scope="col"><span className="visually-hidden">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((r) => (
              <tr key={r._id}>
                {columns.map((c) => <td key={c.key}>{c.cell(r)}</td>)}
                <td className="text-end text-nowrap">{actions(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.pages > 1 && <div className="p-3 border-top"><Pagination currentPage={data.page} totalPages={data.pages} totalItems={data.total} pageSize={Number(params.limit) || 20} onPageChange={(page) => setParams({ ...params, page })} /></div>}
    </>
  );
}

export const SearchBox: React.FC<{ label: string; value: string; onChange: (v: string) => void }> = ({ label, value, onChange }) => {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <form role="search" className="d-flex gap-1" onSubmit={(e) => { e.preventDefault(); onChange(v.trim()); }}>
      <input className="form-control form-control-sm" style={{ minWidth: 180 }} aria-label={label} placeholder={label} value={v} onChange={(e) => setV(e.target.value)} />
      <Button size="sm" variant="secondary" type="submit" aria-label="Search"><i className="bi bi-search" aria-hidden /></Button>
    </form>
  );
};

export const Pick: React.FC<{ label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]>; all?: string }> = ({ label, value, onChange, options, all }) => (
  <select className="form-select form-select-sm w-auto" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
    {all !== undefined && <option value="">{all}</option>}
    {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
  </select>
);

/** Files attached to a record. Each opens through the server's own check of who may see it */
export const DocumentList: React.FC<{ documents: Doc[] }> = ({ documents }) => {
  const toast = useToast();
  const [open, setOpen] = useState<DocumentItem | null>(null);
  if (!documents.length) return <p className="small text-muted mb-0">No files attached.</p>;
  const view = async (d: Doc) => {
    try {
      setOpen(await documentService.getDocument(d._id));
    } catch (e) {
      toast.addToast(errorText(e), "error");
    }
  };
  const get = (d: Doc) => documentService.downloadDocument(d._id, d.originalFilename || d.title || "document").catch((e) => toast.addToast(errorText(e), "error"));
  return (
    <>
      <ul className="list-unstyled small mb-0">
        {documents.map((d) => (
          <li key={d._id} className="d-flex flex-wrap align-items-center gap-2 py-1">
            <i className="bi bi-file-earmark-text text-muted" aria-hidden />
            <span className="text-break">{d.originalFilename || d.title}</span>
            <Button size="sm" variant="ghost" onClick={() => view(d)}>View</Button>
            <Button size="sm" variant="ghost" onClick={() => get(d)}>Download</Button>
          </li>
        ))}
      </ul>
      <DocumentPreviewModal isOpen={!!open} document={open} onClose={() => setOpen(null)} onDownload={(d) => get(d as unknown as Doc)} />
    </>
  );
};

/** Attaches new files; they are stored in the vault of the person who uploads them */
export const FilePicker: React.FC<{ files: Doc[]; onChange: (f: Doc[]) => void; hint: string; title: string; entity: string }> = ({ files, onChange, hint, title, entity }) => {
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const upload = async (file: File) => {
    setProgress(1);
    setError("");
    try {
      const doc = await documentService.uploadDocument(file, { title: `${title}: ${file.name}`.slice(0, 280), documentType: "CERTIFICATE" as never, relatedEntityType: entity }, (p) => setProgress(Math.max(1, p)));
      onChange([...files, { _id: String(doc._id), originalFilename: file.name }]);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setProgress(0);
    }
  };
  return (
    <div className="mb-3">
      <div className="small fw-semibold mb-1">Files</div>
      <p className="form-text mt-0 mb-2">{hint}</p>
      {files.length > 0 && (
        <ul className="small ps-3 mb-2">
          {files.map((f) => (
            <li key={f._id}>{f.originalFilename || f.title} <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => onChange(files.filter((x) => x._id !== f._id))}>Remove</button></li>
          ))}
        </ul>
      )}
      <label className="btn btn-sm btn-outline-secondary mb-0">
        {progress ? `Uploading… ${progress}%` : "Upload PDF or image"}
        <input type="file" className="visually-hidden" accept=".pdf,.png,.jpg,.jpeg" disabled={progress > 0} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f); }} />
      </label>
      {error && <p className="small text-danger mt-1 mb-0" role="alert">{error}</p>}
    </div>
  );
};

/** Finds a person by name or employee ID */
export const PersonPicker: React.FC<{ label: string; search: (q: string) => Promise<Array<{ _id: string; name: string; employeeId: string; detail?: string }>>; onPick: (p: { _id: string; name: string; employeeId: string }) => void; picked?: string; onClear?: () => void; required?: boolean; hint?: string }> = ({ label, search, onPick, picked, onClear, required, hint }) => {
  const id = useId();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Awaited<ReturnType<typeof search>> | null>(null);
  const [error, setError] = useState("");
  const fn = useRef(search);
  fn.current = search;
  useEffect(() => {
    if (q.trim().length < 2) return setFound(null);
    let live = true;
    const t = setTimeout(() => fn.current(q).then((r) => live && (setFound(r), setError("")), (e) => live && setError(errorText(e))), 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  return (
    <Field label={label} htmlFor={id} required={required} hint={hint}>
      {picked ? (
        <div className="d-flex align-items-center gap-2"><span>{picked}</span>{onClear && <Button size="sm" variant="ghost" onClick={onClear}>Change</Button>}</div>
      ) : (
        <>
          <input id={id} className="form-control form-control-sm" autoComplete="off" placeholder="Name or employee ID" value={q} onChange={(e) => setQ(e.target.value)} />
          {error && <div className="small text-danger">{error}</div>}
          {found && (
            <div className="list-group mt-1" style={{ maxHeight: 180, overflowY: "auto" }}>
              {found.length === 0 && <div className="small text-muted p-2">Nobody found.</div>}
              {found.map((p) => (
                <button key={p._id} type="button" className="list-group-item list-group-item-action py-1 small" onClick={() => { onPick(p); setQ(""); setFound(null); }}>
                  {p.name} <span className="text-muted">({p.employeeId}{p.detail ? `, ${p.detail}` : ""})</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </Field>
  );
};

export const Steps: React.FC<{ steps: Step[] }> = ({ steps }) => (
  <ol className="list-unstyled small mb-0">
    {steps.map((s, i) => (
      <li key={i} className="d-flex gap-2 py-1">
        <i className={`bi ${s.done ? "bi-check-circle-fill text-success" : s.current ? "bi-hourglass-split text-warning" : "bi-circle text-muted"}`} aria-hidden />
        <span>
          <strong>{s.label}</strong>{" "}
          <span className="text-muted">{s.done ? `approved by ${s.done.byName}, ${fmtDate(s.done.at)}${s.done.comment ? `: ${s.done.comment}` : ""}` : s.current ? `waiting (${s.roles.map(human).join(" or ")})` : `${s.roles.map(human).join(" or ")}`}</span>
        </span>
      </li>
    ))}
  </ol>
);

export const History: React.FC<{ events: HistoryEvent[] }> = ({ events }) => (
  <ul className="small ps-3 mb-0">
    {[...events].reverse().map((h, i) => <li key={i}>{fmtDate(h.at)}: {human(h.action)} by {h.byName}{h.comment ? ` — ${h.comment}` : ""}</li>)}
  </ul>
);

export const Facts: React.FC<{ items: Array<[string, React.ReactNode]> }> = ({ items }) => (
  <dl className="row small mb-0">
    {items.filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => (
      <React.Fragment key={k}><dt className="col-sm-4 text-muted fw-normal">{k}</dt><dd className="col-sm-8 mb-1 text-break">{v}</dd></React.Fragment>
    ))}
  </dl>
);
export const Part: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => <div className="mt-3"><h3 className="h6 fw-bold mb-2">{title}</h3>{children}</div>;

/** Approve, return or reject, with the reason the last two need */
export const DecisionBox: React.FC<{ onDecide: (action: "APPROVE" | "RETURN" | "REJECT", comment?: string) => Promise<void>; approveLabel?: string }> = ({ onDecide, approveLabel = "Approve" }) => {
  const id = useId();
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const go = async (a: "APPROVE" | "RETURN" | "REJECT") => {
    if (a !== "APPROVE" && comment.trim().length < 5) return setError("Give a reason of at least 5 characters.");
    setBusy(a);
    setError("");
    try {
      await onDecide(a, comment.trim() || undefined);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="border rounded p-3 mt-3 bg-light">
      <label className="form-label small fw-semibold" htmlFor={id}>Your decision</label>
      <textarea id={id} rows={2} className="form-control form-control-sm mb-2" placeholder="Comment; required to return or reject" maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
      {error && <p className="small text-danger mb-2" role="alert">{error}</p>}
      <div className="d-flex flex-wrap gap-2">
        <Button size="sm" loading={busy === "APPROVE"} disabled={!!busy} onClick={() => go("APPROVE")}>{approveLabel}</Button>
        <Button size="sm" variant="secondary" loading={busy === "RETURN"} disabled={!!busy} onClick={() => go("RETURN")}>Return for correction</Button>
        <Button size="sm" variant="danger" loading={busy === "REJECT"} disabled={!!busy} onClick={() => go("REJECT")}>Reject</Button>
      </div>
    </div>
  );
};

/** Asks for the reason an action is recorded with */
export const ReasonModal: React.FC<{ ask: { title: string; text: string; confirm: string; run: (reason: string) => Promise<void> } | null; onClose: () => void }> = ({ ask, onClose }) => {
  const id = useId();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setReason("");
    setError("");
  }, [ask]);
  if (!ask) return null;
  const go = async () => {
    setBusy(true);
    try {
      await ask.run(reason.trim());
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen onClose={onClose} title={ask.title} footer={<><Button variant="secondary" onClick={onClose}>Back</Button><Button loading={busy} disabled={reason.trim().length < 5} onClick={go}>{ask.confirm}</Button></>}>
      <p className="small">{ask.text}</p>
      <Field label="Reason" htmlFor={id} required hint="At least 5 characters. It is kept in the history."><textarea id={id} rows={3} className="form-control form-control-sm" maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      {error && <p className="small text-danger" role="alert">{error}</p>}
    </Modal>
  );
};

export interface ReportFilters { departments: Array<[string, string]>; designations?: string[]; classifications?: Array<[string, string]>; categories?: Array<[string, string]> }
/** Reports over the records themselves, with their exports */
export const ReportPanel: React.FC<{ keys: string[]; mine?: boolean; filters: ReportFilters }> = ({ keys, mine, filters }) => {
  const toast = useToast();
  const { years } = useAcademicYears();
  const [titles, setTitles] = useState<Array<{ key: string; title: string }>>([]);
  const [key, setKey] = useState(keys[0]);
  const [f, setF] = useState<Params>({});
  const [data, setData] = useState<ServiceReport | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const params: Params = { ...f, scope: mine ? "mine" : "team" };
  const dep = JSON.stringify([key, params]);
  useEffect(() => {
    serviceReportApi.list().then(setTitles, () => undefined);
  }, []);
  useEffect(() => {
    let live = true;
    const [k, p] = JSON.parse(dep);
    setData(null);
    setError("");
    serviceReportApi.get(k, p).then((d) => live && setData(d), (e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [dep]);
  const set = (k: string) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const out = async (format: "csv" | "xlsx" | "pdf") => {
    setBusy(format);
    try {
      await serviceReportApi.export(key, format, params);
    } catch (e) {
      toast.addToast(errorText(e), "error");
    } finally {
      setBusy("");
    }
  };
  const today = key === "strength" || key === "classification";
  const unit = key === "labs" || key === "centres";
  const SHOWN = 200;
  return (
    <Section
      title="Reports"
      subtitle="Counted from the records when you open them."
      actions={<>{(["xlsx", "csv", "pdf"] as const).map((x) => <Button key={x} size="sm" variant="secondary" loading={busy === x} disabled={!!busy || !data} onClick={() => out(x)}>{x === "xlsx" ? "Excel" : x === "csv" ? "CSV" : "Print / PDF"}</Button>)}</>}
    >
      <div className="d-flex flex-wrap gap-2 p-3 border-bottom">
        <Pick label="Report" value={key} onChange={(k) => { setKey(k); setF(({ status: _s, category: _c, ...rest }) => rest); }} options={keys.map((k) => [k, titles.find((t) => t.key === k)?.title ?? human(k)])} />
        {!today && <Pick label="Academic year" all="All years" value={String(f.academicYear ?? "")} onChange={(v) => setF((x) => ({ ...x, academicYear: v, calendarYear: undefined }))} options={years.map((y) => [y, y])} />}
        {!today && <Pick label="Calendar year" all="Any calendar year" value={String(f.calendarYear ?? "")} onChange={(v) => setF((x) => ({ ...x, calendarYear: v, academicYear: undefined }))} options={Array.from({ length: 12 }, (_, i) => String(new Date().getFullYear() + 1 - i)).map((y) => [y, y])} />}
        {!mine && filters.departments.length > 1 && <Pick label="Department" all="All departments" value={String(f.departmentId ?? "")} onChange={set("departmentId")} options={filters.departments} />}
        {!mine && filters.designations && !unit && <Pick label="Designation" all="All designations" value={String(f.designation ?? "")} onChange={set("designation")} options={filters.designations.map((d) => [d, d])} />}
        {!mine && filters.classifications && !unit && <Pick label="Classification" all="All classifications" value={String(f.classification ?? "")} onChange={set("classification")} options={[...filters.classifications, ["NONE", "Not classified"]]} />}
        {today && <Pick label="Employment status" all="Every status" value={String(f.status ?? "")} onChange={set("status")} options={[...["AWAITING_JOINING", "ACTIVE", "ON_PROBATION", "ON_CONTRACT", "ON_LEAVE", "SUSPENDED"].map((s): [string, string] => [s, human(s)]), ["NONE", "Not recorded"]]} />}
        {key === "contributions" && filters.categories && <Pick label="Kind" all="Every kind" value={String(f.category ?? "")} onChange={set("category")} options={filters.categories} />}
        {key === "contributions" && <Pick label="Status" all="Verified and waiting" value={String(f.status ?? "")} onChange={set("status")} options={[["VERIFIED", "Verified only"], ["SUBMITTED", "Submitted"], ["RETURNED_FOR_CORRECTION", "Needs correction"], ["REJECTED", "Rejected"]]} />}
        {unit && <Pick label="Status" all="Active, suspended, closed" value={String(f.status ?? "")} onChange={set("status")} options={["ACTIVE", "SUSPENDED", "CLOSED", "PROPOSED"].map((s) => [s, human(s)])} />}
      </div>
      {error ? <Empty icon="bi-exclamation-triangle" text={error} /> : !data ? <p className="text-muted p-3 mb-0" role="status">Loading…</p> : !data.rows.length ? <Empty icon="bi-file-earmark-text" text="No records match." /> : (
        <>
          <p className="small text-muted px-3 pt-3 mb-2">{data.scopeName} · {data.period} · {data.rows.length} {data.rows.length === 1 ? "row" : "rows"}{data.rows.length > SHOWN ? `; the first ${SHOWN} are shown, exports have all` : ""}{data.note ? `. ${data.note}` : ""}</p>
          <div className="table-responsive">
            <table className="table-custom w-100 mb-0">
              <thead><tr>{data.columns.map((c) => <th key={c.key} scope="col" className={c.number ? "text-end" : ""}>{c.label}</th>)}</tr></thead>
              <tbody>{data.rows.slice(0, SHOWN).map((r, i) => <tr key={i}>{data.columns.map((c) => <td key={c.key} className={c.number ? "text-end" : ""}>{/^\d{4}-\d{2}-\d{2}$/.test(String(r[c.key])) ? fmtDate(String(r[c.key])) : r[c.key]}</td>)}</tr>)}</tbody>
              {data.totals && <tfoot><tr className="fw-bold">{data.columns.map((c) => <td key={c.key} className={c.number ? "text-end" : ""}>{data.totals![c.key]}</td>)}</tr></tfoot>}
            </table>
          </div>
        </>
      )}
    </Section>
  );
};
