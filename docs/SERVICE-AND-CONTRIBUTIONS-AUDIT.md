# Audit and plan: appointments, service history, contributions, HRMS

Audit taken on `main` at 82bc521, before any change. Paths are under `server/src` unless they start with `client/`.

Status words: **Full** (works end to end), **Partial**, **Frontend only**, **Backend only**, **Missing integration**, **None**, **Blocked** (needs an outside system or credentials).

## 1. What exists

| Requested feature | Existing model | Existing API | Existing page | Current implementation | Missing functionality | Recommended action |
|---|---|---|---|---|---|---|
| Faculty profile and dossier | `models/Faculty.ts` | `/faculty`, `/dossier` | `client/src/pages/FacultyProfilePage.tsx`, `DossierPage.tsx` | Full | Employment status, contract dates | Extend `Faculty.employment` |
| Appointment records | `Faculty.employment` (joiningDate, cadre, employmentType, probationStatus) | read through `/faculty`, `/dossier` | Dossier, reports | Partial: one current value each, no order behind it. `joiningDate` defaults to the day the profile was created | Orders, contract dates, authorities, states, history | New `ServiceRecord` model; `Faculty.employment` stays as the current summary |
| Appointment orders | none | none | none | None | All of it | `ServiceRecord`, with files in the existing vault (`models/Document.ts`: versions, encryption, guarded download) |
| Joining report and approval | none | none | none | None | All of it | `ServiceRecord` of kind JOINING tied to its order |
| Promotion orders and history | none. `Faculty.designation` is overwritten by `services/admin.service.ts` `updateUser` and by `services/faculty-import.service.ts` | `/admin/users/:id`, `/admin/import` | `client/src/pages/admin/UsersTab.tsx` | Partial: current designation only | Orders, history, previous and new values | `ServiceRecord`; block direct overwrites once a person has approved service records |
| Service timeline | `Faculty.experience[]` (past employers, HOD verified) | `/faculty/:id/experience` | Profile, Academic tab | Partial: earlier employment only | Official service at this institution | Derive the timeline from approved `ServiceRecord`s; leave `experience[]` for past employers |
| Faculty classification | `SystemMasterItem` FACULTY_CATEGORY, `Faculty.facultyCategory` | `/faculty-affiliations`, `/faculty-affiliations/categories/defaults`, `/admin/masters` | `client/src/pages/setup/FacultyAffiliationsTab.tsx`, `admin/MastersTab.tsx` | Partial: configurable list, current value replaced in place | Part-time default, employment details, effective dates, evidence, history | Extend the master item's `metadata`; history comes from `ServiceRecord`s |
| Committee contributions | `models/FacultyCommittee.ts` | `/dossier/records/committee` | `client/src/pages/DossierRecordsPage.tsx` (`/portal/committees`) | Full: role, order reference, tenure, meetings, reports, outcomes, evidence, review | Nothing essential | Reuse unchanged; show it inside the contributions page |
| Admission support | Committee type ADMISSION; category in the old `AppraisalCycle` | none | none | Partial | Counselling, campaigns, visits, outreach | New contribution category |
| Accreditation support | Committee types NAAC, NBA, NIRF; `AccreditationTemplate`, `ReportSnapshot` | `/accreditation`, `/report-snapshots` | `client/src/pages/AccreditationPage.tsx` | Full for reports; none for who did the work | Contribution per faculty member | New category that links to existing templates and snapshots |
| Internship coordination | `StudentProject` type INTERNSHIP (guide of one student project) | `/student-projects` | `StudentProjectsPage.tsx` | Partial | Programme coordination, several coordinators | New category; students referenced from `models/Student.ts` |
| Placement support | Committee type PLACEMENT | none | none | Partial | Drives, training, mock interviews | New category |
| Laboratory work | label in the old `AppraisalCycle` only | none | none | None | All of it | New `InstitutionalUnit` (kind LAB) plus category |
| Centres | none | none | none | None | All of it | `InstitutionalUnit` (kind CENTRE) with proposal, approval, closure |
| Custom contributions | `ActivityForm`, `ActivityEntry` | `/custom-activities` | `OtherActivitiesPage.tsx` | Full | None | Leave as is |
| Verification workflow | `models/dossierWorkflow.ts`, `ApprovalHistory` | `/approvals` | `ApprovalQueuePage.tsx` | Full, single level | Configurable levels, archive | Reuse the fields and the queue; add levels in a `ServicePolicy` |
| Delegated verification | `models/Delegation.ts` | `/delegations` | `setup/DelegationsTab.tsx` | Full for 10 record types | Contributions | Add a CONTRIBUTION type that must be named in the delegation |
| PBAS/CAS appraisal | `AppraisalPolicy`, `AppraisalScorecard` | `/appraisal-policies`, `/scorecards` | `AppraisalPoliciesPage.tsx`, `ScorecardPage.tsx` | Full, 16 metrics, verified and provisional marks | Contributions as a source | Add one metric, CONTRIBUTIONS, to the same engine |
| Reports and exports | `SavedReport`, `ReportSnapshot` | `/reports`, `/custom-reports` | `ReportsPage.tsx` | Full for academic records | Strength, joining, promotions, contributions, labs, centres | New report group on the new page, real records only |
| HRMS inbound | `ApiKey` | `/erp/v1/staff`, `/workload`, `/feedback`, `/records/:kind` | `governance/IntegrationsTab.tsx` | Full for staff accounts pushed in | Service fields, field ownership, conflicts | Keep; add a push endpoint per connection |
| HRMS Excel and CSV | `ImportJob` | `/admin/import` | `admin/FacultyImportModal.tsx` | Full for accounts | Service fields, mapping | Keep; add a mapped import |
| HRMS outbound sync | `IntegrationSetting` (Crossref, ORCID, ROR, Scopus, WoS, QS) | `/integrations` | `IntegrationsTab.tsx` | None for HRMS | All of it | New connection, run, conflict models and adapters. **Blocked** for any named vendor until credentials and a test system exist |
| Payroll references | none | none | none | None | All of it | Optional PAYROLL connection storing references only |
| Scheduled jobs | `AutomationState` | none | Reminders tab | Full (`platform/services/automationScheduler.ts`) | HRMS sync | Add the due syncs to it |
| Sealed credentials | `utils/totp.ts` `encryptSecret` | | | Full (AES-256-GCM, `TWO_FACTOR_KEY`) | None | Reuse |
| Audit log and notifications | `AuditLog`, `Notification` | `/audit-logs`, `/notifications` | both pages | Full | New actions | Reuse |
| Tenant isolation | `tenancy/tenantModel.ts`, `tenancy/context.ts` | all | | Full: the model resolves to the database of the signed-in institution | None | Every new model uses `tenantModel()` |

Existing sensitive fields: `Faculty.basicInfo` already holds PAN and Aadhaar numbers entered by faculty. Nothing new reads or sends them.

## 2. Plan

1. **Service records.** One model, `ServiceRecord`, for every official event (appointment, joining, contract renewal, promotion, transfer, designation change, classification change, probation, confirmation, status change, resignation, retirement, termination, institution-defined). It has its own approval levels. Only an approved record changes the profile. Corrections create a new version; the old one is kept as superseded. The timeline and classification history are read from these records, so there is no second store to drift.
2. **Classification.** The existing category list gains employment details. Once a person has approved service records, the old screens can no longer overwrite the category, designation or department.
3. **Contributions.** One model, `InstitutionalContribution`, for seven categories with fields per category, reusing the dossier review fields. Committees stay where they are. `InstitutionalUnit` holds laboratories and centres with their teams.
4. **Appraisal.** One new metric. A contribution linked to a committee record shares its key, and the engine counts a key once per appraisal.
5. **Integration.** `ErpConnection`, `ErpSyncRun`, `ErpConflict`, `PayrollReference`; adapters for JSON REST and files; validated outbound calls; one pipeline for pull, push, file and retry.
6. **Screens.** Two pages (Appointment & Service, Institutional Contributions) with tabs per role, and one tab in Integrations & Governance.
7. **Migration.** A dry-run-by-default script that drafts one unverified record per faculty member from the old fields and can undo itself.
8. **Tests.** Suites 93 (service), 94 (contributions and appraisal), 95 (HRMS and payroll), then the full regression run.
