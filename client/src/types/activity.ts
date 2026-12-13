export const ACTIVITY_TYPES = {
  CONFERENCE: 'CONFERENCE',
  WORKSHOP: 'WORKSHOP',
  SEMINAR: 'SEMINAR',
  FDP: 'FDP',
  STTP: 'STTP',
  WEBINAR: 'WEBINAR',
  TRAINING: 'TRAINING',
  TECHNICAL_EVENT: 'TECHNICAL_EVENT',
  INVITED_TALK: 'INVITED_TALK',
} as const;

export type ActivityType = (typeof ACTIVITY_TYPES)[keyof typeof ACTIVITY_TYPES];

export const ACTIVITY_TYPE_LABELS: Record<ActivityType, string> = {
  CONFERENCE: 'Conference',
  WORKSHOP: 'Workshop',
  SEMINAR: 'Seminar',
  FDP: 'Faculty Development Program (FDP)',
  STTP: 'Short Term Training Program (STTP)',
  WEBINAR: 'Webinar',
  TRAINING: 'Training Programme',
  TECHNICAL_EVENT: 'Technical Event (hackathon, symposium, expo)',
  INVITED_TALK: 'Invited Talk / Guest Lecture',
};

export const ACTIVITY_TYPE_SHORT_LABELS: Record<ActivityType, string> = {
  CONFERENCE: 'Conference',
  WORKSHOP: 'Workshop',
  SEMINAR: 'Seminar',
  FDP: 'FDP',
  STTP: 'STTP',
  WEBINAR: 'Webinar',
  TRAINING: 'Training',
  TECHNICAL_EVENT: 'Technical event',
  INVITED_TALK: 'Invited talk',
};

/** What the faculty member did at the event, counted separately */
export const PARTICIPATION_ROLES = ['ATTENDED', 'PRESENTED', 'ORGANISED', 'RESOURCE_PERSON'] as const;
export type ParticipationRole = (typeof PARTICIPATION_ROLES)[number];
export const PARTICIPATION_ROLE_LABELS: Record<ParticipationRole, string> = {
  ATTENDED: 'Attended',
  PRESENTED: 'Presented',
  ORGANISED: 'Organised',
  RESOURCE_PERSON: 'Resource person',
};
export const ACTIVITY_LEVELS = ['DEPARTMENT', 'INSTITUTION', 'STATE', 'NATIONAL', 'INTERNATIONAL'] as const;
export type ActivityLevel = (typeof ACTIVITY_LEVELS)[number];
export const ACTIVITY_LEVEL_LABELS: Record<ActivityLevel, string> = {
  DEPARTMENT: 'Department',
  INSTITUTION: 'Institution',
  STATE: 'State',
  NATIONAL: 'National',
  INTERNATIONAL: 'International',
};

export const ACTIVITY_STATUS = {
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  UNDER_REVIEW: 'UNDER_REVIEW',
  VERIFIED: 'VERIFIED',
  RETURNED_FOR_CORRECTION: 'RETURNED_FOR_CORRECTION',
  REJECTED: 'REJECTED',
} as const;

export type ActivityStatus = (typeof ACTIVITY_STATUS)[keyof typeof ACTIVITY_STATUS];

export const ACTIVITY_STATUS_LABELS: Record<ActivityStatus, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under Review',
  VERIFIED: 'Verified',
  RETURNED_FOR_CORRECTION: 'Returned for Correction',
  REJECTED: 'Rejected',
};

export const ACTIVITY_STATUS_BADGE_VARIANTS: Record<
  ActivityStatus,
  'primary' | 'success' | 'warning' | 'danger' | 'neutral' | 'info'
> = {
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  UNDER_REVIEW: 'warning',
  VERIFIED: 'success',
  RETURNED_FOR_CORRECTION: 'warning',
  REJECTED: 'danger',
};

export const ACTIVITY_MODES = {
  ONLINE: 'Online',
  OFFLINE: 'Offline',
  HYBRID: 'Hybrid',
} as const;

export type ActivityMode = (typeof ACTIVITY_MODES)[keyof typeof ACTIVITY_MODES];

export interface AcademicActivity {
  _id: string;
  facultyId: string;
  userId: string;
  departmentId: string;
  facultyName: string;
  facultyEmployeeId: string;
  activityType: ActivityType;
  title: string;
  organizer: string;
  academicYear: string;
  status: ActivityStatus;

  // Dates & Duration
  date?: string;
  startDate?: string;
  endDate?: string;
  duration?: string;
  hours?: number;

  // Location & Country
  location?: string;
  country?: string;

  // Participation & Role
  participationType?: string;
  role?: string;

  // Conference specific
  paperPresented?: boolean;
  presentationTitle?: string;
  associatedPublication?: string;

  // Seminar specific
  topic?: string;

  // FDP / STTP specific
  mode?: ActivityMode;

  participationRole?: ParticipationRole;
  eventRoles?: ParticipationRole[];
  level?: ActivityLevel;
  reportUrl?: string;
  eventId?: string;
  /** EVENT: added from a verified organised event and kept in step with it */
  source?: 'SELF' | 'EVENT';

  // Certificate / Document
  certificateUrl?: string;
  certificateFileName?: string;

  // Notes & Workflow
  remarks?: string;
  reviewRemarks?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  submittedAt?: string;

  createdAt: string;
  updatedAt: string;
}

export interface ActivityInput {
  activityType: ActivityType;
  title: string;
  organizer: string;
  academicYear: string;

  date?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  duration?: string | null;
  hours?: number | null;

  location?: string | null;
  country?: string | null;

  participationType?: string | null;
  role?: string | null;

  paperPresented?: boolean;
  presentationTitle?: string | null;
  associatedPublication?: string | null;

  topic?: string | null;
  mode?: ActivityMode;

  certificateUrl?: string | null;
  certificateFileName?: string | null;
  remarks?: string | null;
  participationRole?: ParticipationRole | null;
  level?: ActivityLevel | null;
  reportUrl?: string | null;
}

export interface ActivityFilters {
  page?: number;
  limit?: number;
  search?: string;
  activityType?: ActivityType;
  status?: ActivityStatus;
  academicYear?: string;
  mode?: ActivityMode;
  departmentId?: string;
  facultyId?: string;
  myActivities?: boolean;
}

export interface YearlySummary {
  academicYear: string;
  total: number;
  conferences: number;
  workshops: number;
  seminars: number;
  fdp: number;
  sttp: number;
  webinars: number;
  training: number;
  technicalEvents: number;
  verified: number;
}

export interface ActivityAnalytics {
  totalActivities: number;
  totalVerified: number;
  totalSubmitted: number;
  totalConferences: number;
  totalWorkshops: number;
  totalSeminars: number;
  totalFdp: number;
  totalSttp: number;
  totalWebinars: number;
  totalTraining: number;
  totalTechnicalEvents: number;
  papersPresentedCount: number;
  activitiesByType: Record<string, number>;
  activitiesByStatus: Record<string, number>;
  yearlySummaries: YearlySummary[];
}
