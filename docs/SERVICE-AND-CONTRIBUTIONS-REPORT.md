# Final report: appointments, service history, classification, institutional contributions, ERP/HRMS

Branch `faculty-service-management`, from `main` at 82bc521. Nothing is committed yet.
The audit and plan written before any change are in `docs/SERVICE-AND-CONTRIBUTIONS-AUDIT.md`.

Status words used here: **Completed** (built, tested by automated suites and, where it has a screen, used in the browser), **Partially completed**, **Not implemented**, **Blocked** (needs something outside this codebase).

## 1. Audit summary

The application had current-value fields only: `Faculty.employment` (joining date, cadre, employment type, probation) and `Faculty.designation` and `facultyCategory`, all overwritten in place by the admin screens and the Excel import. There were no orders, no joining reports, no promotion history and no service timeline. Committees (`FacultyCommittee`), accreditation templates and snapshots, custom activity forms, the approval queue, delegations, the appraisal engine, sealed credentials, the audit log, notifications and tenant isolation already worked and were reused. HRMS data could come in only as pushed staff accounts or an account import; there was no mapped sync, no conflict handling and nothing for payroll. Details: audit document, section 1.

## 2. Reused unchanged

Committee records and their page (`/portal/committees`); document vault with versions, encryption and server-side access checks; `AccreditationTemplate` and `ReportSnapshot`; `Student` master; custom activity forms; `ApprovalHistory`; audit log; notifications; `encryptSecret`/`decryptSecret` (AES-256-GCM); `tenantModel` and `runInTenant`; the automation scheduler; `Modal`, `Tabs`, `Pagination`, `DocumentPreviewModal`, `PageHeader` and the setup page parts.

## 3. Existing parts enhanced

| Area | Change |
|---|---|
| `Faculty` model | Employment status, contract start/end, probation end, place of work, reporting officer; employment type gains VISITING, PART_TIME, OTHER |
| Faculty categories (`SystemMasterItem`) | Full-time, contract dates required, appointment type |
| Admin user edit, faculty import, category assignment | Refuse to overwrite designation, department or classification of a person whose values come from approved service records |
| Document archiving | Evidence of a submitted or approved record cannot be archived |
| Appraisal engine | New metric CONTRIBUTIONS with filters by kind and role; a contribution linked to a committee is counted once |
| Delegations | New record type CONTRIBUTION (must be chosen by name) |
| Approval queue | Shows institutional contributions |
| Role permissions | VERIFY_CONTRIBUTIONS, MANAGE_SERVICE_RECORDS, MANAGE_UNITS |
| API keys | Scope PAYROLL; `/erp/v1/connections/:id/preview` and `/commit` for pushed data |
| Platform health | One ERP check: counts and state only, never institution data |
| Automation scheduler | Runs scheduled HRMS syncs |
| Period reports, performance tracker, record links, notification links | Know the new record types |

## 4. New

Server: `models/ServiceRecord.ts`, `models/InstitutionalContribution.ts` (contributions and laboratories/centres), `models/ErpConnection.ts` (connections, runs, conflicts, links, payroll references); services `approval-steps`, `service-guard`, `service-record`, `contribution`, `institutional-unit`, `erp-http`, `erp-sync`, `service-report`; `routes/service.routes.ts`; migration script `tenant-migrate-service.ts`; suites 93, 94, 95 and their shared kit.

Client: `pages/ServiceRecordsPage.tsx`, `pages/ContributionsPage.tsx`, `pages/governance/ErpTab.tsx`, `pages/service/` (shared parts, service record forms, contribution forms, laboratories and centres), `services/service-records.service.ts`; menu group "Service & Contributions"; the ERP & HRMS tab under Integrations & Governance.

## 5. Not implemented, and why

| Item | Status | Reason |
|---|---|---|
| A named vendor's HRMS or payroll adapter | **Blocked** | No provider, credentials or documented test system. The generic REST, file and push connection is built and tested against a local stand-in only; it is **not** shown to work with any real ERP/HRMS |
| Salary, bank, tax, payslip data | Not implemented, on purpose | The spec forbids it without explicit authorisation. Such columns are refused at mapping and dropped at read |
| Student, placement or inventory ERP | Not implemented, on purpose | Out of scope per the spec. Equipment is a list of stock-register references |
| Sending data back to an HRMS (outbound write) | Not implemented | Not asked for; sync is read-only into FacultyCore |
| Separate "My Service History" page | Merged | The history is the main part of "My appointment & service"; a separate page would duplicate it |

## 6. Data models

- **ServiceRecord**: kind (14 kinds), faculty, department, order number/date, effective date, appointing authority, appointment type, classification, contract and probation dates, designation and previous designation, new and previous department, promotion category, pay level (only when the institution allows it), reporting officer, place of work, new status, joining link to its order, documents, status (8 states), steps and approvals, version and `supersedes` link, source (MANUAL, HRMS, MIGRATION), history. **ServicePolicy**: approval steps for orders, joining reports and contributions; joining required; document required; record pay level; the institution's own lists.
- **InstitutionalContribution**: category (7), title, role, dates, academic year, details per category, participants, unit, committee, accreditation template and report, students (IDs only), documents, status, steps, version, verified snapshot, history.
- **InstitutionalUnit**: LAB or CENTRE, centre type, department, purpose, objectives, establishment and approval order, funding, facilities, equipment references, members with role and dates, register entries, documents, status (PROPOSED, ACTIVE, SUSPENDED, CLOSED, REJECTED), history.
- **ErpConnection, ErpSyncRun, ErpConflict, ErpLink, PayrollReference**: see `models/ErpConnection.ts`. The secret is sealed and never selected by default.

All of them use `tenantModel`, so each institution's data lives in its own database.

## 7. APIs

All under `/api/t/<institution>`:
`/service-records` (options, people, policy, classifications, timeline, list, create, get, update, submit, decision, cancel, correct);
`/contributions` (options, colleagues, students, list, create, get, update, delete draft, submit, decision, reopen, archive);
`/units` (list, create, get, update, status, members, end member, register);
`/service-reports` (list, overview, 9 reports as JSON, CSV, Excel or printable PDF);
`/erp-connections` (list, create, update, status, test, sync, template, preview, import, runs, retry, conflicts, decide, payroll);
`/erp/v1/connections/:id/preview|commit` (API key with HRMS or PAYROLL scope).

## 8. Pages

| Page | Who | Tabs |
|---|---|---|
| Appointment & service `/portal/service` | everyone | My appointment & service (service history, classification periods, own records, joining report), Overview, Service records, Waiting for me, Classifications, Reports, Approval steps |
| Institutional contributions `/portal/contributions` | everyone | My contributions, Overview, All/Department contributions, Waiting for me, Laboratories & centres, Reports |
| Integrations & governance, ERP & HRMS tab | Admin, Principal | Connections, Sync history, To decide, Payroll references |

Menu entries per role, all in one "Service & Contributions" group: Faculty (My Appointment & Service, My Institutional Contributions, Centre & Lab Overview); HOD (the two "My" entries, Department Faculty Service Records, Service Orders to Decide, Contribution Verification, Department Institutional Activities); Dean (Faculty Service Overview, Institutional Contribution Review, Accreditation Contributions); Principal (Institutional Faculty Strength, Appointment & Promotion Overview, Contribution Dashboard, Centre & Lab Overview); Admin (Appointment Management, Service Records, Faculty Classification, Institutional Contributions); ERP & HRMS for Admin and Principal under Integrations & Governance, with the sync and error logs inside it. Platform super admin sees only the ERP health check.

## 9. Permissions and workflows

- Orders are entered by Admin and Principal (and an HOD for their department if granted). Each passes the institution's 1 to 4 steps. Nobody approves their own record, a record they entered or the same record twice. Only an approved record changes the profile; an upload never does.
- An appointment takes effect when its joining report is approved (if the policy says so). The person files their own joining report; the reporting officer may take the first step.
- Corrections make a new version; the approved one stays in force until the new one is approved and is kept as replaced.
- Contributions: the owner submits; HOD (or a named delegate), Dean and Principal steps per policy; return and reject need a reason; a verified record is reopened only with a reason and its verified version is kept. Shared work is one record with everyone listed. The same work twice is refused.
- Centres start as proposals decided by Principal or Admin; laboratories are added by the HOD or the institution.

## 10. Integration architecture and import formats

One pipeline: read (REST pull with page, offset or cursor paging, pushed JSON with an API key, or a CSV/XLSX file) → map only the configured columns → check → compare with current values → apply, or raise a conflict. For each field the institution chooses who decides: the HRMS, FacultyCore, or a person each time. A value that comes from an approved service record or a verified profile is never overwritten. A difference is listed once however often it arrives, and accepting a change to designation, department, classification or status creates a dated service record. Runs take a database lock (one at a time per connection), record counts and failed rows, and failed rows can be retried. Repeated syncs with the same data change nothing. Outbound calls go over https only, to public addresses unless the host is named in `ERP_ALLOW_PRIVATE_HOSTS`, with timeouts and size limits. Credentials are encrypted, never returned (only "a key is stored"), destroyed on revoke, and not reused when the address moves to another host.

File import: first row holds column names; the connection's mapping names them. "Download an empty file with your columns" gives the template. Excel (.xlsx) or CSV, up to 10,000 rows.

## 11. Migration

`npm run tenant:migrate-service -- --tenant CODE` shows what it would do; `--apply` makes one DRAFT initial appointment per faculty member without a service record, filled from the profile and marked as coming from earlier records (nothing is submitted, approved or changed in the profile); `--undo` removes drafts nobody has touched. Running it twice makes nothing twice. It has **not** been run on the hosted database.

## 12. Tests and results

| Check | Result |
|---|---|
| Suite 93: appointments, joining, promotion, classification, history, corrections, guards, migration | 83 passed, 0 failed |
| Suite 94: contributions, approvals, delegates, units, appraisal without double counting, reports | 60 passed, 0 failed |
| Suite 95: HRMS REST/file/push, repeated sync, conflicts, retry, payroll, credentials never exposed, tenant isolation | 47 passed, 0 failed |
| Full server regression | 70 of 70 suites passed (before: 67 suites) |
| Server and client type-check; client build | Clean |
| Client lint (oxlint) | No errors; warnings of the kinds already present across the codebase |
| Browser, on an isolated local test database | Admin: classifications loaded, appointment order created with a file and submitted; the admin could not approve their own entry. Principal: the order appeared under Waiting for me and was approved, and the history showed it with "Awaiting joining" and the classification period. The file opened through the secure viewer. HRMS file connection: a salary column was refused; the CSV check reported unchanged and failed rows without saving; the import and its history, with retry, were shown. Contributions overview, laboratories and centres, and the ERP tab loaded with real counts. Layout checked at 375 px, 768 px and desktop widths, with no sideways page scrolling |

The 22 acceptance items: 1 to 21 are covered by suites 93 to 95 and the regression run (items 1, 2, 5, 6, 7, 15, 16, 17 and 18 were also done in the browser). Item 22 (desktop, tablet, mobile) was checked in the browser for the main pages. Joining reports and contribution forms were tested through the API, not clicked through in the browser.

## 13. Known limitations

- No real ERP/HRMS has been connected (see section 5).
- The demo database has none of the new records; it was not changed.
- The PDF export is a printable page that the browser saves as PDF, the same as the existing reports.
- If an existing PDF viewer has the keyboard focus, Escape does not close it; clicking outside it does. This is the existing viewer's behaviour.
- Reports show the first 200 rows on screen; exports contain all rows.

## 14. Environment variables and credentials

No new required variables. Optional: `ERP_ALLOW_PRIVATE_HOSTS` (server), a comma-separated list of campus hosts the ERP connection may call, such as `erp.campus.local,10.0.0.5:8443`. ERP credentials are entered on the ERP & HRMS tab and sealed with the existing `TWO_FACTOR_KEY`; that key must stay set and unchanged.

## 15. Manual configuration after deployment

1. Admin: Appointment & service → Classifications → "Add the usual ones", then adjust.
2. Admin or Principal: Approval steps (steps, joining required, document required, pay level, promotion categories, appointment types, own events).
3. Role permissions: check VERIFY_CONTRIBUTIONS, MANAGE_SERVICE_RECORDS, MANAGE_UNITS.
4. Optionally run the migration script per institution, then complete and submit the drafts.
5. For an HRMS: create a connection (address and key from the provider, or a file), map the columns, choose who decides each field, test, preview, then sync. For pushed data, create an API key with the HRMS or PAYROLL scope.
6. To count contributions in appraisal, add a CONTRIBUTIONS rule to the appraisal policy.
