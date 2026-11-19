export type UserRole = 'admin' | 'hr_user';

export const APPLICATION_STATUSES = [
  'New',
  'HR Screening',
  'Shortlisted',
  'Interview Scheduled',
  'Selected',
  'Hired',
  'On Hold',
  'Rejected',
  'Withdrawn',
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const NOTICE_PERIOD_OPTIONS = [
  'Immediate Joining',
  '7 Days',
  '15 Days',
  '30 Days',
  '45 Days',
  '60 Days',
  '90 Days',
  'Negotiable',
  'Other',
] as const;

export type NoticePeriodOption = (typeof NOTICE_PERIOD_OPTIONS)[number];

export const INTERVIEW_TYPES = ['Telephonic', 'Video Call', 'Physical'] as const;
export type InterviewType = (typeof INTERVIEW_TYPES)[number];

export const INTERVIEW_OUTCOMES = [
  'Scheduled',
  'Completed',
  'Rescheduled',
  'No Show',
  'Cancelled',
] as const;
export type InterviewOutcome = (typeof INTERVIEW_OUTCOMES)[number];

export const AI_ANALYSIS_STATUSES = [
  'Pending',
  'Processing',
  'Completed',
  'Failed',
  'Manual Review Required',
] as const;
export type AiAnalysisStatus = (typeof AI_ANALYSIS_STATUSES)[number];

export interface HrUser {
  id: number;
  fullName: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface JobPosition {
  id: number;
  title: string;
  department: string;
  minExperienceYears: number;
  maxExperienceYears: number | null;
  description: string;
  mandatorySkills: string[];
  preferredSkills: string[];
  isActive: boolean;
  displayOrder?: number;
  candidateCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CandidateDocument {
  id: number;
  candidateId: number;
  docType: 'resume' | 'portfolio';
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  extractionStatus: 'pending' | 'completed' | 'manual_review_required' | 'failed';
  uploadedAt: string;
}

export interface ExtractedResumeInfo {
  candidateName: string | null;
  currentJobTitle: string | null;
  totalExperience: string | null;
  previousCompanies: string[];
  education: string[];
  qualifications: string[];
  technicalSkills: string[];
  softwareKnowledge: string[];
  relevantProjectExperience: string[];
  employmentHistory: string[];
  certifications: string[];
}

export interface FormResumeComparisonItem {
  field: string;
  submittedValue: string;
  resumeValue: string;
  status: 'match' | 'mismatch' | 'missing_in_resume' | 'verify';
  note: string;
}

export interface ResumeAiAnalysis {
  id: number;
  candidateId: number;
  applicationId: number;
  documentId: number | null;
  status: AiAnalysisStatus;
  modelName: string | null;
  ollamaBaseUrl: string | null;
  professionalSummary: string | null;
  extractedInfo: ExtractedResumeInfo | null;
  jobRelevantExperience: string | null;
  keyStrengths: string[];
  verificationItems: string[];
  interviewQuestions: string[];
  discrepancies: FormResumeComparisonItem[];
  aiLimitationsNote: string | null;
  errorMessage: string | null;
  attempts: number;
  createdAt: string;
  completedAt: string | null;
  updatedAt: string;
}

export interface InterviewRecord {
  id: number;
  candidateId: number;
  applicationId: number;
  candidateName?: string;
  candidateCode?: string;
  positionTitle?: string;
  interviewType: InterviewType;
  scheduledAt: string;
  interviewerName: string;
  remarks: string;
  feedback: string;
  outcome: InterviewOutcome;
  isFollowup: boolean;
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StatusHistoryRecord {
  id: number;
  candidateId: number;
  applicationId: number;
  previousStatus: string | null;
  newStatus: ApplicationStatus;
  changedByUserId: number | null;
  changedByName: string;
  remarks: string;
  changedAt: string;
}

export interface AuditLogRecord {
  id: number;
  userId: number | null;
  userName: string;
  userRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface CandidateListItem {
  id: number;
  candidateCode: string;
  applicationId: number;
  fullName: string;
  positionId: number;
  positionTitle: string;
  department: string;
  city: string;
  state: string;
  pinCode: string;
  contactNumber: string;
  email: string;
  totalExperienceYears: number;
  totalExperienceMonths: number;
  currentMonthlySalaryInr: number | null;
  expectedMonthlySalaryInr: number | null;
  noticePeriod: string;
  customNoticePeriod: string | null;
  status: ApplicationStatus;
  isDraft: boolean;
  isArchived: boolean;
  source: 'hr_entry' | 'self_submission';
  aiStatus: AiAnalysisStatus | null;
  hasResume: boolean;
  portfolioCount: number;
  portfolioLink: string;
  submittedAt: string;
  createdByName: string;
}

export interface CandidateDetail extends CandidateListItem {
  additionalNotes: string;
  internalHrRemarks: string;
  consentGiven: boolean;
  consentTimestamp: string | null;
  documents: CandidateDocument[];
  latestAnalysis: ResumeAiAnalysis | null;
  interviews: InterviewRecord[];
  statusHistory: StatusHistoryRecord[];
  activityHistory: AuditLogRecord[];
}

export interface DuplicateMatch {
  candidateId: number;
  candidateCode: string;
  fullName: string;
  contactNumber: string;
  email: string;
  positionTitle: string;
  status: ApplicationStatus;
  reasons: string[];
}

export interface DashboardSummary {
  counts: {
    totalCandidates: number;
    applicationsThisMonth: number;
    newToday: number;
    pendingScreening: number;
    shortlisted: number;
    interviewsScheduled: number;
    selected: number;
    hired: number;
  };
  charts: {
    monthlyApplications: { month: string; count: number }[];
    byPosition: { position: string; count: number }[];
    byStatus: { status: string; count: number }[];
    byExperience: { range: string; count: number }[];
    byNoticePeriod: { noticePeriod: string; count: number }[];
  };
  upcomingInterviews: InterviewRecord[];
}

export interface SystemSettings {
  ollamaEnabled: boolean;
  ollamaBaseUrl: string;
  ollamaModel: string;
  ollamaTimeoutMs: number;
  ollamaLastConnectedAt: string | null;
  autoAiOnUpload: boolean;
  duplicateWarningEnabled: boolean;
  backupRetentionDays: number;
  dataRetentionDays: number;
}

export interface DemoCleanupPreview {
  candidateCount: number;
  candidates: {
    id: number;
    candidateCode: string;
    fullName: string;
    email: string;
    submittedAt: string;
  }[];
  demoUserCount: number;
  demoUsers: {
    id: number;
    fullName: string;
    email: string;
    role: UserRole;
  }[];
  genuineCandidatesPreserved: number;
}

export interface OllamaTestAnalysisResult {
  success: boolean;
  model: string;
  baseUrl: string;
  durationMs: number;
  professionalSummary?: string;
  interviewQuestionsCount?: number;
  technicalSkillsCount?: number;
  error?: string;
}

export type ReportType =
  | 'all_candidates'
  | 'position_wise'
  | 'monthly_applications'
  | 'shortlisted'
  | 'interview_scheduled'
  | 'selected'
  | 'hired'
  | 'salary_expectations'
  | 'experience_summary';
