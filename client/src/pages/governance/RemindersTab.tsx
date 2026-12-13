import React, { useCallback, useEffect, useState } from "react";
import { Badge, Button, useToast } from "../../components";
import {
  remindersApi,
  when,
  type EscalationRole,
  type ReminderLogLine,
  type ReminderRule,
  type ReminderRun,
} from "../../services/governance.service";
import { Empty, Section, errorText } from "../setup/shared";
import { ReportScheduleSection } from "./ReportScheduleSection";

const ROLE_LABELS: Record<EscalationRole, string> = {
  HOD: "HoD",
  DEAN: "Dean",
  PRINCIPAL: "Principal",
};

const RuleRow: React.FC<{
  rule: ReminderRule;
  onSaved: (r: ReminderRule) => void;
}> = ({ rule, onSaved }) => {
  const toast = useToast();
  const [r, setR] = useState(rule);
  const [busy, setBusy] = useState(false);
  useEffect(() => setR(rule), [rule]);
  const id = rule.kind.toLowerCase();
  const num = (
    key: "leadDays" | "afterDays" | "repeatEveryDays" | "escalateAfterDays",
    label: string,
    hint: string,
  ) => (
    <div className="col-6 col-md-3">
      <label className="form-label small mb-1" htmlFor={`${id}-${key}`}>
        {label}
      </label>
      <input
        id={`${id}-${key}`}
        type="number"
        min={0}
        max={365}
        className="form-control form-control-sm"
        value={r[key]}
        onChange={(e) => setR({ ...r, [key]: Number(e.target.value) })}
        aria-describedby={`${id}-${key}-hint`}
      />
      <div id={`${id}-${key}-hint`} className="form-text">
        {hint}
      </div>
    </div>
  );
  const dirty = JSON.stringify(r) !== JSON.stringify(rule);
  return (
    <li className="list-group-item py-3">
      <div className="d-flex flex-wrap justify-content-between gap-2">
        <div>
          <div className="form-check form-switch">
            <input
              id={`${id}-on`}
              className="form-check-input"
              type="checkbox"
              role="switch"
              checked={r.enabled}
              onChange={(e) => setR({ ...r, enabled: e.target.checked })}
            />
            <label
              className="form-check-label fw-semibold"
              htmlFor={`${id}-on`}
            >
              {rule.label}
            </label>
          </div>
          <div className="small text-muted">{rule.who}</div>
        </div>
        <Button
          size="sm"
          disabled={!dirty}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              onSaved(await remindersApi.update(rule.kind, r));
              toast.addToast(`${rule.label}: saved`, "success");
            } catch (e) {
              toast.addToast(errorText(e), "error");
            } finally {
              setBusy(false);
            }
          }}
        >
          Save
        </Button>
      </div>
      <div className="row g-2 mt-1">
        {rule.uses.includes("leadDays") &&
          num(
            "leadDays",
            "Start reminding (days before due)",
            "How early the first reminder goes.",
          )}
        {rule.uses.includes("afterDays") &&
          num(
            "afterDays",
            "Remind after waiting (days)",
            "Counted from submission or saving.",
          )}
        {num("repeatEveryDays", "Repeat every (days)", "0: remind once only.")}
        {num(
          "escalateAfterDays",
          "Escalate after (days)",
          rule.kind === "TARGETS"
            ? "Counted from the first reminder. 0: never."
            : rule.uses.includes("leadDays")
              ? "Counted from the due date. 0: never."
              : "Counted after the first reminder point. 0: never.",
        )}
        <fieldset className="col-12">
          <legend className="form-label small mb-1">Escalate to</legend>
          <div className="d-flex gap-3">
            {(Object.keys(ROLE_LABELS) as EscalationRole[]).map((role) => (
              <label
                key={role}
                className="form-check-label small d-flex align-items-center gap-1"
              >
                <input
                  type="checkbox"
                  className="form-check-input mt-0"
                  checked={r.escalateTo.includes(role)}
                  onChange={(e) =>
                    setR({
                      ...r,
                      escalateTo: e.target.checked
                        ? [...r.escalateTo, role]
                        : r.escalateTo.filter((x) => x !== role),
                    })
                  }
                />
                {ROLE_LABELS[role]}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </li>
  );
};

export const RemindersTab: React.FC = () => {
  const toast = useToast();
  const [rules, setRules] = useState<ReminderRule[] | null>(null);
  const [log, setLog] = useState<{
    lastRunAt?: string;
    lastSummary?: string;
    log: ReminderLogLine[];
  } | null>(null);
  const [run, setRun] = useState<ReminderRun | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [r, l] = await Promise.all([
        remindersApi.rules(),
        remindersApi.log(),
      ]);
      setRules(r);
      setLog(l);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const go = async (send: boolean) => {
    if (
      send &&
      !window.confirm(
        "Send the reminders that are due now? People are notified (and emailed if they chose email).",
      )
    )
      return;
    setBusy(send ? "run" : "preview");
    try {
      const r = send ? await remindersApi.run() : await remindersApi.preview();
      setRun(r);
      if (send) {
        toast.addToast(
          `${r.sent} reminder${r.sent === 1 ? "" : "s"} sent`,
          "success",
        );
        await load();
      }
    } catch (e) {
      toast.addToast(errorText(e), "error");
    } finally {
      setBusy("");
    }
  };

  if (error) return <Empty icon="bi-bell-slash" text={error} />;
  if (!rules) return <p className="text-muted">Loading…</p>;
  const anyOn = rules.some((r) => r.enabled);

  return (
    <>
      <Section
        title="Reminder rules"
        subtitle="Reminders go out once a day as notifications; each person’s own email choices apply. Faculty enter a record once, and HoDs are reminded of what is waiting instead of collecting spreadsheets."
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={!anyOn}
              loading={busy === "preview"}
              onClick={() => go(false)}
            >
              See what is due
            </Button>
            <Button
              size="sm"
              disabled={!anyOn}
              loading={busy === "run"}
              onClick={() => go(true)}
            >
              Send now
            </Button>
          </>
        }
      >
        <ul className="list-group list-group-flush">
          {rules.map((r) => (
            <RuleRow
              key={r.kind}
              rule={r}
              onSaved={(s) =>
                setRules(
                  (cur) => cur?.map((x) => (x.kind === s.kind ? s : x)) ?? null,
                )
              }
            />
          ))}
        </ul>
      </Section>

      {run && (
        <Section
          title={run.dryRun ? "Due now (nothing sent yet)" : "Sent"}
          subtitle={`${run.planned.length} reminder${run.planned.length === 1 ? "" : "s"}, ${run.planned.filter((p) => p.level === 1).length} escalated. ${run.notRepeatedYet} already sent recently and not repeated yet.`}
        >
          {run.planned.length === 0 ? (
            <Empty icon="bi-check2-circle" text="Nothing is due." />
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr>
                    <th scope="col">To</th>
                    <th scope="col">Reminder</th>
                    <th scope="col">Rule</th>
                  </tr>
                </thead>
                <tbody>
                  {run.planned.slice(0, 300).map((p, i) => (
                    <tr key={`${p.subject}-${p.recipientId}-${p.level}-${i}`}>
                      <td className="small text-nowrap">
                        {p.recipientName || "—"}
                      </td>
                      <td>
                        {p.level === 1 && (
                          <Badge variant="warning">Escalated</Badge>
                        )}{" "}
                        <span className="small fw-semibold">{p.title}</span>
                        <div className="small text-muted">{p.message}</div>
                      </td>
                      <td className="small">
                        {rules.find((r) => r.kind === p.kind)?.label}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      <ReportScheduleSection />

      <Section
        title="Recently sent"
        subtitle={
          log?.lastRunAt
            ? `Last run ${when(log.lastRunAt)}: ${log.lastSummary}`
            : "Nothing has been sent yet."
        }
      >
        {!log?.log.length ? (
          <Empty icon="bi-inbox" text="No reminders sent yet." />
        ) : (
          <div className="table-responsive" style={{ maxHeight: 360 }}>
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th scope="col">Last sent</th>
                  <th scope="col">To</th>
                  <th scope="col">Reminder</th>
                  <th scope="col" className="text-end">
                    Times
                  </th>
                </tr>
              </thead>
              <tbody>
                {log.log.map((l) => (
                  <tr key={l._id}>
                    <td className="small text-nowrap">{when(l.lastSentAt)}</td>
                    <td className="small">{l.recipientName}</td>
                    <td className="small">{l.title}</td>
                    <td className="small text-end">{l.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
};
