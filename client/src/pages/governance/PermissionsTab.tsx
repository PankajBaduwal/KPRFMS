import React, { useEffect, useState } from "react";
import { Button, useToast } from "../../components";
import {
  permissionsApi,
  when,
  type PermissionView,
} from "../../services/governance.service";
import { Section, errorText } from "../setup/shared";

const ROLE_LABELS: Record<string, string> = {
  ADMIN: "Administrator",
  PRINCIPAL: "Principal",
  DEAN: "Dean",
  HOD: "HOD",
  FACULTY: "Faculty",
};
const ROLES = Object.keys(ROLE_LABELS);

/** Every adjustable permission against every role; fixed rules are listed but cannot be changed */
export const PermissionsTab: React.FC = () => {
  const toast = useToast();
  const [view, setView] = useState<PermissionView | null>(null);
  const [grants, setGrants] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    permissionsApi.get().then(
      (v) => {
        setView(v);
        setGrants(v.grants);
      },
      (e) => setError(errorText(e)),
    );
  }, []);

  const dirty = view && JSON.stringify(view.grants) !== JSON.stringify(grants);
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const v = await permissionsApi.save(grants);
      setView(v);
      setGrants(v.grants);
      toast.addToast("Role permissions saved", "success");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!view)
    return error ? (
      <p className="text-danger small" role="alert">
        {error}
      </p>
    ) : (
      <p className="text-muted">Loading…</p>
    );
  const groups = [...new Set(view.permissions.map((p) => p.group))];
  return (
    <>
      <Section
        title="Role permissions"
        subtitle="Choose which roles may do each of these at your institution. A dash means the permission cannot be given to that role. Changes take effect at once and are recorded in the audit log."
        actions={
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={!dirty || busy}
              onClick={() => setGrants(view.grants)}
            >
              Undo changes
            </Button>
            <Button size="sm" disabled={!dirty} loading={busy} onClick={save}>
              Save
            </Button>
          </>
        }
      >
        {error && (
          <p className="text-danger small px-3 pt-3" role="alert">
            {error}
          </p>
        )}
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead>
              <tr>
                <th scope="col">Permission</th>
                {ROLES.map((r) => (
                  <th scope="col" key={r} className="text-center">
                    {ROLE_LABELS[r]}
                  </th>
                ))}
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g}>
                <tr className="table-light">
                  <th
                    scope="rowgroup"
                    colSpan={ROLES.length + 1}
                    className="small text-uppercase text-muted"
                  >
                    {g}
                  </th>
                </tr>
                {view.permissions
                  .filter((p) => p.group === g)
                  .map((p) => (
                    <tr key={p.key}>
                      <th scope="row" className="fw-normal small">
                        {p.label}
                      </th>
                      {ROLES.map((r) => {
                        if (!p.options.includes(r))
                          return (
                            <td
                              key={r}
                              className="text-center text-muted"
                              aria-label="Not available"
                            >
                              —
                            </td>
                          );
                        const fixed = p.fixed.includes(r);
                        const on = fixed || (grants[p.key] ?? []).includes(r);
                        return (
                          <td key={r} className="text-center">
                            <input
                              type="checkbox"
                              className="form-check-input"
                              checked={on}
                              disabled={fixed}
                              title={fixed ? "Always kept" : undefined}
                              aria-label={`${ROLE_LABELS[r]}: ${p.label}${fixed ? " (always kept)" : ""}`}
                              onChange={(e) =>
                                setGrants((cur) => ({
                                  ...cur,
                                  [p.key]: e.target.checked
                                    ? [...new Set([...(cur[p.key] ?? []), r])]
                                    : (cur[p.key] ?? []).filter((x) => x !== r),
                                }))
                              }
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
              </tbody>
            ))}
          </table>
        </div>
        {view.updatedAt && (
          <p className="small text-muted px-3 py-2 mb-0">
            Last changed {when(view.updatedAt)} by {view.updatedByName ?? "—"}.
          </p>
        )}
      </Section>
      <Section title="Rules that cannot be changed">
        <ul className="small px-4 py-3 mb-0">
          {view.fixedRules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </Section>
    </>
  );
};
