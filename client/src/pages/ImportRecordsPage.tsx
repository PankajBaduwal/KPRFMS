import React, { useEffect, useState } from "react";
import { PageHeader, Button, useToast } from "../components";
import { useAuthStore } from "../stores/authStore";
import {
  recordsImportService,
  type ImportKind,
  type ImportTemplate,
  type RecordsImportResult,
} from "../services/records-import.service";
import { formatErrorMessage } from "../utils/errorHandler";

const MANAGERS = ["ADMIN", "PRINCIPAL", "DEAN", "HOD"];

/** Bring existing records and teaching workload in from Excel: check first, then import */
const ImportRecordsPage: React.FC = () => {
  const role = useAuthStore((s) => s.user?.role ?? "FACULTY");
  const toast = useToast();
  const [templates, setTemplates] = useState<ImportTemplate[]>([]);
  const [kind, setKind] = useState<ImportKind>("PUBLICATION");
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<RecordsImportResult | null>(null);
  const [busy, setBusy] = useState<"" | "check" | "import">("");
  const [error, setError] = useState("");

  useEffect(() => {
    recordsImportService.templates().then(
      (t) =>
        setTemplates(
          t.filter((x) => x.kind !== "WORKLOAD" || MANAGERS.includes(role)),
        ),
      (e) =>
        setError(
          formatErrorMessage(e, "The import types could not be loaded."),
        ),
    );
  }, [role]);

  const current = templates.find((t) => t.kind === kind);
  const run = async (commit: boolean) => {
    if (!file) return;
    setBusy(commit ? "import" : "check");
    setError("");
    try {
      const r = await recordsImportService.importFile(kind, file, commit);
      setResult(r);
      if (commit)
        toast.addToast(
          `Imported ${r.summary.saved} row(s).${r.summary.failed ? ` ${r.summary.failed} could not be saved.` : ""}`,
          r.summary.failed ? "warning" : "success",
        );
    } catch (e) {
      setError(formatErrorMessage(e, "The file could not be checked."));
    } finally {
      setBusy("");
    }
  };

  return (
    <div>
      <PageHeader
        title="Import from Excel"
        subtitle={
          MANAGERS.includes(role)
            ? "Bring existing records and teaching workload in from a spreadsheet. Each imported record is sent for verification, just as if the faculty member had submitted it."
            : "Bring your existing records in from a spreadsheet. Each imported record is sent for verification, just as if you had entered it yourself."
        }
      />
      <div className="card mt-3">
        <div className="card-body">
          <div className="row g-3 align-items-end">
            <div className="col-md-4">
              <label className="form-label" htmlFor="imp-kind">
                What are you importing?
              </label>
              <select
                id="imp-kind"
                className="form-select"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as ImportKind);
                  setResult(null);
                }}
              >
                {templates.map((t) => (
                  <option key={t.kind} value={t.kind}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-md-auto">
              <Button
                variant="ghost"
                onClick={() => recordsImportService.downloadTemplate(kind)}
                icon={<i className="bi bi-download" aria-hidden />}
              >
                Download template
              </Button>
            </div>
            <div className="col-md-4">
              <label className="form-label" htmlFor="imp-file">
                Filled-in file (.xlsx or .csv)
              </label>
              <input
                id="imp-file"
                type="file"
                accept=".xlsx,.csv"
                className="form-control"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setResult(null);
                }}
              />
            </div>
            <div className="col-md-auto">
              <Button
                disabled={!file}
                loading={busy === "check"}
                onClick={() => run(false)}
              >
                Check file
              </Button>
            </div>
          </div>
          {current && (
            <p className="small text-muted mt-3 mb-0">
              Columns:{" "}
              {current.columns
                .map((c) => c.header + (c.required ? " *" : ""))
                .join(", ")}
              . Faculty are matched by employee ID.
              {kind === "PUBLICATION" &&
                " A paper the same person has already recorded is refused; the same paper by colleagues becomes one shared record."}
              {kind === "WORKLOAD" &&
                " Subjects must already be set up for that academic year; clashes are refused as they would be on the allocation screen."}
            </p>
          )}
          {error && (
            <p className="text-danger small mt-2 mb-0" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>

      {result && (
        <div className="card mt-3">
          <div className="card-body">
            <h2 className="h6">
              {result.committed
                ? "Import finished"
                : "Check result: nothing has been saved yet"}
            </h2>
            <p className="small mb-2">
              {result.summary.total} row(s): {result.summary.valid} ready,{" "}
              {result.summary.errors} with problems
              {result.committed &&
                `, ${result.summary.saved} saved${result.summary.failed ? `, ${result.summary.failed} failed while saving` : ""}`}
              .
            </p>
            {!result.committed && result.summary.valid > 0 && (
              <Button
                loading={busy === "import"}
                onClick={() => run(true)}
                className="mb-3"
              >
                Import {result.summary.valid} valid row(s)
              </Button>
            )}
            <div className="table-responsive">
              <table className="table table-sm align-middle">
                <thead>
                  <tr>
                    <th scope="col">Row</th>
                    <th scope="col">Faculty</th>
                    <th scope="col">Record</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r) => (
                    <tr key={r.row}>
                      <td>{r.row}</td>
                      <td>
                        {r.facultyName ?? "—"}{" "}
                        <span className="text-muted small">{r.employeeId}</span>
                      </td>
                      <td>{r.title || "—"}</td>
                      <td>
                        {r.action === "SAVE" && (
                          <span className="badge text-bg-info">Ready</span>
                        )}
                        {r.action === "SAVED" && (
                          <span className="badge text-bg-success">
                            Saved, awaiting verification
                          </span>
                        )}
                        {(r.action === "ERROR" || r.action === "FAILED") && (
                          <ul className="small text-danger mb-0 ps-3">
                            {r.errors.map((e) => (
                              <li key={e}>{e}</li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ImportRecordsPage;
