import React, { useEffect, useState } from "react";
import { Button, useToast } from "../../components";
import { apiGet, apiPost, apiPut } from "../../api/client";
import { Section, errorText } from "../setup/shared";

type PeriodType = "MONTH" | "QUARTER" | "HALF_YEAR" | "ACADEMIC_YEAR" | "CALENDAR_YEAR";
interface Schedule {
  enabled: boolean;
  periodTypes: PeriodType[];
  scope: "INSTITUTION" | "EACH_DEPARTMENT";
  daysAfterEnd: number;
  updatedByName?: string;
}
interface Planned {
  periodId: string;
  periodName: string;
  scope: string;
}
interface RunResult {
  planned: Planned[];
  prepared: number;
  failed: string[];
}
const TYPES: Array<[PeriodType, string]> = [
  ["MONTH", "Monthly"],
  ["QUARTER", "Quarterly"],
  ["HALF_YEAR", "Half-yearly"],
  ["ACADEMIC_YEAR", "Academic year"],
  ["CALENDAR_YEAR", "Calendar year"],
];

/** Draft period reports prepared automatically when a period ends; a Dean or the Principal still approves */
export const ReportScheduleSection: React.FC = () => {
  const toast = useToast();
  const [s, setS] = useState<Schedule | null>(null);
  const [due, setDue] = useState<RunResult | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    apiGet<Schedule>("/reminders/report-schedule").then(
      (r) => setS(r.data),
      (e) => setError(errorText(e)),
    );
  }, []);
  if (error) return null;
  if (!s) return null;
  const toggle = (t: PeriodType) => setS({ ...s, periodTypes: s.periodTypes.includes(t) ? s.periodTypes.filter((x) => x !== t) : [...s.periodTypes, t] });
  const save = async () => {
    setBusy("save");
    try {
      setS((await apiPut<Schedule>("/reminders/report-schedule", { enabled: s.enabled, periodTypes: s.periodTypes, scope: s.scope, daysAfterEnd: s.daysAfterEnd })).data);
      toast.addToast("Schedule saved", "success");
    } catch (e) {
      toast.addToast(errorText(e), "error");
    } finally {
      setBusy("");
    }
  };
  const go = async (prepare: boolean) => {
    if (prepare && !window.confirm("Prepare the draft reports that are due now? Approvers are notified.")) return;
    setBusy(prepare ? "run" : "preview");
    try {
      const r = (await apiPost<RunResult>(`/reminders/report-schedule/${prepare ? "run" : "preview"}`, {})).data;
      setDue(r);
      if (prepare) toast.addToast(`${r.prepared} draft report${r.prepared === 1 ? "" : "s"} prepared`, r.failed.length ? "warning" : "success");
    } catch (e) {
      toast.addToast(errorText(e), "error");
    } finally {
      setBusy("");
    }
  };
  return (
    <Section
      title="Prepare period reports automatically"
      subtitle="Once a reporting period ends, a draft activity report is prepared from the records on file and the Dean and Principal (and the department's HoD) are told. Nothing is approved automatically."
      actions={
        <>
          <Button size="sm" variant="outline" loading={busy === "preview"} onClick={() => go(false)}>
            See what is due
          </Button>{" "}
          <Button size="sm" variant="outline" loading={busy === "run"} onClick={() => go(true)}>
            Prepare now
          </Button>
        </>
      }
    >
      <div className="p-3">
        <label className="form-check-label d-flex align-items-center gap-2 mb-3">
          <input type="checkbox" className="form-check-input mt-0" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} />
          Prepare drafts every day for periods that have ended
        </label>
        <div className="row g-3 align-items-end">
          <fieldset className="col-md-5">
            <legend className="form-label small fw-semibold mb-1">Periods</legend>
            <div className="d-flex flex-wrap gap-3">
              {TYPES.map(([t, label]) => (
                <label key={t} className="form-check-label small d-flex align-items-center gap-1">
                  <input type="checkbox" className="form-check-input mt-0" checked={s.periodTypes.includes(t)} onChange={() => toggle(t)} />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="col-md-3">
            <label className="form-label small fw-semibold mb-1" htmlFor="rs-scope">
              Reports for
            </label>
            <select id="rs-scope" className="form-select form-select-sm" value={s.scope} onChange={(e) => setS({ ...s, scope: e.target.value as Schedule["scope"] })}>
              <option value="EACH_DEPARTMENT">The institution and each department</option>
              <option value="INSTITUTION">The whole institution only</option>
            </select>
          </div>
          <div className="col-md-2">
            <label className="form-label small fw-semibold mb-1" htmlFor="rs-days">
              Days after the period ends
            </label>
            <input id="rs-days" type="number" min={0} max={90} className="form-control form-control-sm" value={s.daysAfterEnd} onChange={(e) => setS({ ...s, daysAfterEnd: Math.max(0, Math.min(90, Number(e.target.value) || 0)) })} />
          </div>
          <div className="col-md-2">
            <Button size="sm" loading={busy === "save"} disabled={!s.periodTypes.length} onClick={save}>
              Save schedule
            </Button>
          </div>
        </div>
        {due && (
          <div className="small mt-3">
            {due.planned.length === 0 ? (
              <span className="text-muted">No ended period is waiting for a draft.</span>
            ) : (
              <>
                <div className="fw-semibold">{due.prepared ? `${due.prepared} prepared` : `${due.planned.length} due`}:</div>
                <ul className="mb-0 ps-3">
                  {due.planned.map((p, i) => (
                    <li key={i}>
                      {p.periodName} · {p.scope}
                    </li>
                  ))}
                </ul>
                {due.failed.length > 0 && <div className="text-danger mt-1">{due.failed.join(" ")}</div>}
              </>
            )}
          </div>
        )}
      </div>
    </Section>
  );
};
