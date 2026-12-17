export { User, type IUser, USER_STATUS, type UserStatus, markPasswordChanged } from './User.js';
export { Department, type IDepartment } from './Department.js';
export { AuditLog, type IAuditLog, AUDIT_ACTIONS, type AuditAction } from './AuditLog.js';
export { Faculty, type IFaculty, type VerificationStatus } from './Faculty.js';
export {
  Publication,
  type IPublicationDoc,
  PUBLICATION_TYPES,
  type PublicationType,
  PUBLICATION_LIFECYCLE_STATUS,
  type PublicationLifecycleStatus,
  PUBLICATION_VERIFICATION_STATUS,
  type PublicationVerificationStatus,
  INDEXING_TYPES,
  type IndexingType,
  QUARTILES,
  type Quartile,
  AUTHOR_POSITIONS,
  type AuthorPosition,
} from './Publication.js';
export {
  Project,
  type IProjectDoc,
  type ICoInvestigator,
  type IProjectDocument,
  PROJECT_STATUS,
  type ProjectStatus,
  FUNDING_TYPES,
  type FundingType,
  UTILIZATION_STATUS,
  type UtilizationStatus,
} from './Project.js';
export {
  AcademicActivity,
  type IAcademicActivityDoc,
  ACTIVITY_TYPES,
  type ActivityType,
  ACTIVITY_STATUS,
  type ActivityStatus,
  ACTIVITY_MODES,
  type ActivityMode,
} from './AcademicActivity.js';
export {
  Patent,
  type IPatentDocument,
  PATENT_STATUS,
  type PatentStatus,
  PATENT_VERIFICATION,
  type PatentVerification,
} from './Patent.js';
export {
  Copyright,
  type ICopyrightDocument,
  COPYRIGHT_VERIFICATION,
  type CopyrightVerification,
} from './Copyright.js';
export {
  Consultancy,
  type IConsultancyDocument,
  CONSULTANCY_STATUS,
  type ConsultancyStatus,
  CONSULTANCY_VERIFICATION,
  type ConsultancyVerification,
} from './Consultancy.js';
export {
  StudentMentoring,
  type IStudentMentoringDoc,
  type IInteractionRecord,
  MENTORING_STATUS,
  type MentoringStatus,
  MENTOR_ROLES,
  type MentorRole,
  INTERACTION_TYPES,
  type InteractionType,
} from './StudentMentoring.js';
export {
  StudentProject,
  type IStudentProjectDoc,
  STUDENT_PROJECT_STATUS,
  type StudentProjectStatus,
  STUDENT_PROJECT_TYPES,
  type StudentProjectType,
} from './StudentProject.js';
export {
  PhdScholar,
  type IPhdScholarDoc,
  PHD_STAGES,
  PHD_STAGE_ORDER,
  type PhdStage,
  THESIS_STATUS,
  type ThesisStatus,
} from './PhdScholar.js';
export { Subject, type ISubject } from './Subject.js';
export { FacultyAllocation, type IFacultyAllocation } from './FacultyAllocation.js';
export {
  WorkloadConfig,
  type IWorkloadConfig,
  type ICadreThreshold,
  type WorkloadStatus,
} from './WorkloadConfig.js';
export {
  TimetableSlot,
  type ITimetableSlot,
  DAYS_OF_WEEK,
  type DayOfWeek,
  STANDARD_PERIOD_TIMES,
} from './TimetableSlot.js';
export {
  FacultyAttendance,
  type IFacultyAttendance,
  ATTENDANCE_STATUS,
  type AttendanceStatus,
  ATTENDANCE_SOURCE,
  type AttendanceSource,
  CORRECTION_STATUS,
  type CorrectionStatus,
} from './FacultyAttendance.js';
export {
  AttendanceCorrectionRequest,
  type IAttendanceCorrectionRequest,
  CORRECTION_REQUEST_STATUS,
  type CorrectionRequestStatus,
} from './AttendanceCorrectionRequest.js';
export {
  LeaveApplication,
  type ILeaveApplication,
  type ILeaveReviewStep,
  LEAVE_TYPE,
  type LeaveType,
  LEAVE_STATUS,
  type LeaveStatus,
  WORKFLOW_STAGE,
  type WorkflowStage,
} from './LeaveApplication.js';
export {
  LeaveBalance,
  type ILeaveBalance,
  type ILeaveTypeBalance,
  DEFAULT_LEAVE_ENTITLEMENTS,
} from './LeaveBalance.js';
export {
  Notification,
  type INotification,
  NOTIFICATION_EVENTS,
  type NotificationEvent,
} from './Notification.js';
export {
  NotificationPreference,
  type INotificationPreference,
} from './NotificationPreference.js';
export {
  AppraisalCycle,
  type IAppraisalCycle,
  type ICategoryConfig,
  type ICriterionConfig,
  type AppraisalCategoryKey,
  type CycleStatus,
  APPRAISAL_CATEGORIES,
  CYCLE_STATUSES,
  getDefaultCategories,
} from './AppraisalCycle.js';
export {
  FacultyAppraisal,
  type IFacultyAppraisal,
  type ICategorySubmission,
  type IEvidenceDocument,
  type ICriterionResponse,
  type IStageEvaluation,
  type IReviewHistoryEntry,
  type AppraisalStatus,
  type WorkflowStage as AppraisalWorkflowStage,
  APPRAISAL_STATUSES,
  WORKFLOW_STAGES as APPRAISAL_WORKFLOW_STAGES,
  calculateGrade,
} from './FacultyAppraisal.js';
export { Program, type IProgram, DEGREE_LEVELS, type DegreeLevel } from './Program.js';
export { AcademicYear, type IAcademicYear } from './AcademicYear.js';
export { Semester, type ISemester, SEMESTER_TYPES, type SemesterType } from './Semester.js';
export {
  SystemMasterItem,
  type ISystemMasterItem,
  MASTER_CATEGORIES,
  type MasterCategory,
} from './SystemMasterItem.js';
export { InstitutionSettings, type IInstitutionSettings } from './InstitutionSettings.js';
export { DocumentRecord, type IDocument } from './Document.js';
export { Session, type ISession } from './Session.js';
export { ImportJob, type IImportJob } from './ImportJob.js';
export { RankingConfig, type IRankingConfig } from './RankingConfig.js';
export { UploadedFile, type IUploadedFile } from './UploadedFile.js';
export { FacultyCourse, type IFacultyCourse } from './FacultyCourse.js';
export { FacultyAchievement, type IFacultyAchievement } from './FacultyAchievement.js';
export { ServiceRecord, ServicePolicy, SERVICE_KINDS, EMPLOYMENT_STATUSES, type IServiceRecord } from './ServiceRecord.js';
export { InstitutionalContribution, InstitutionalUnit, CONTRIBUTION_CATEGORIES, type IInstitutionalContribution, type IInstitutionalUnit } from './InstitutionalContribution.js';
export { ErpConnection, ErpSyncRun, ErpConflict, ErpLink, PayrollReference } from './ErpConnection.js';
export { ActivityForm, ActivityEntry, type IActivityForm, type IActivityEntry } from './ActivityForm.js';
export {
  Delegation,
  type IDelegation,
  DELEGATION_CAPABILITIES,
  DELEGABLE_RECORD_TYPES,
  DELEGATION_STATUS,
  type DelegableRecordType,
} from './Delegation.js';
export { ReportingPeriod, type IReportingPeriod, PERIOD_TYPES, PERIOD_SCHEMES, type PeriodType, type PeriodScheme } from './ReportingPeriod.js';
export { Student, type IStudent, STUDENT_STATUS, type StudentStatus } from './Student.js';
export { PartnerInstitution, type IPartnerInstitution, PARTNER_TYPES, type PartnerType, normalizeInstitutionName } from './PartnerInstitution.js';
export { CanonicalPublication, type ICanonicalPublication, normalizeDoi, normalizeTitle } from './CanonicalPublication.js';
export { CitationProfile, type ICitationProfile, CITATION_SOURCES, type CitationSource } from './CitationProfile.js';
export { Prototype, PROTOTYPE_STAGES, PROTOTYPE_DOC_TYPES } from './Prototype.js';
export { ResearchLink, LINK_SOURCE_KINDS, LINK_OUTCOME_KINDS } from './ResearchLink.js';
export { OrganisedEvent, EVENT_STATUSES, EVENT_VERIFICATION } from './OrganisedEvent.js';
export { FacultyCommittee, COMMITTEE_TYPES, COMMITTEE_LEVELS, COMMITTEE_ROLES } from './FacultyCommittee.js';
export { StudentFeedback, FeedbackScale, FeedbackPolicy } from './StudentFeedback.js';
export { AppraisalPolicy, METRICS, SCORING_MODES, POLICY_STATUSES } from './AppraisalPolicy.js';
export { AppraisalScorecard, SCORECARD_STATUSES } from './AppraisalScorecard.js';
export { AccreditationTemplate, FRAMEWORKS, STARTER_TEMPLATES } from './AccreditationTemplate.js';
export { ReportSnapshot, SNAPSHOT_KINDS, SNAPSHOT_STATUSES } from './ReportSnapshot.js';
export { DepartmentTarget } from './DepartmentTarget.js';
export {
  IntegrationSetting,
  INTEGRATION_PROVIDERS,
  ReminderRule,
  ReminderLog,
  REMINDER_KINDS,
  AutomationState,
  DataPolicy,
  DataExport,
  ErasureRequest,
  CustomField,
  CustomFieldValues,
  CUSTOM_RECORD_TYPES,
  SavedReport,
} from './Governance.js';
