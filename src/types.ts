import type {
  AdminDataScope,
  AdminModuleKey,
  AdminPermissionAction,
  AdminPermissionsMap,
  AdminPreferences,
} from './utils/adminRbac';

export type {
  AdminDataScope,
  AdminModuleKey,
  AdminPermissionAction,
  AdminPermissionsMap,
  AdminPreferences,
};

export type UserRole = 'admin' | 'teacher' | 'student';
export type DifficultyLevel = 'easy' | 'medium' | 'hard';
export type OptionKey = 'A' | 'B' | 'C' | 'D';

export interface AuthUser {
  id: number;
  username: string;
  role: UserRole;
  fullName: string;
  email: string | null;
  mobile: string | null;
  studentId?: number | null;
  studentCode?: string | null;
  course?: string | null;
  teacherId?: number | null;
  teacherCode?: string | null;
  department?: string | null;
  assignedTeacherName?: string | null;
  assignedTeacherCode?: string | null;
  adminCode?: string | null;
  isSuperAdmin?: boolean;
  dataScope?: AdminDataScope;
  designation?: string | null;
  bio?: string | null;
  lastLoginAt?: string | null;
  adminPermissions?: AdminPermissionsMap;
  assignedModules?: AdminModuleKey[];
  adminPreferences?: AdminPreferences;
}

export interface AdminWorkspaceStats {
  studentsCount: number;
  teachersCount: number;
  subjectsCount: number;
  questionsCount: number;
  questionBanksCount: number;
  examinationsCount: number;
  resultsCount: number;
  htmlImportsCount: number;
  uploadedFilesCount: number;
  storageBytes: number;
  activityCount: number;
}

export interface AdminWorkspaceSettings {
  instituteName: string;
  leaderboardEnabled: boolean;
  defaultExamDuration: number;
  defaultMarksPerQuestion: number;
  defaultNegativeMarking: number;
  defaultEntryWindowMinutes: number;
  allowAnswerReviewDefault: boolean;
}

export interface AdminAccountRecord {
  id: number;
  adminCode: string;
  username: string;
  fullName: string;
  email: string;
  mobile: string;
  department: string;
  designation: string;
  bio: string;
  isActive: boolean;
  isSuperAdmin: boolean;
  dataScope: AdminDataScope;
  lastLoginAt: string | null;
  lastLoginIp: string;
  createdBy: number | null;
  createdByName: string | null;
  updatedBy: number | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
  assignedModules: AdminModuleKey[];
  permissions: AdminPermissionsMap;
  preferences: AdminPreferences;
  activityCount: number;
  workspaceStats?: AdminWorkspaceStats;
}

export type SubjectStatus = 'active' | 'inactive' | 'archived';

export interface SubjectTeacherRef {
  id: number;
  teacherCode: string;
  fullName: string;
}

export interface Subject {
  id: number;
  name: string;
  code: string;
  description: string | null;
  course?: string;
  iconKey?: string;
  status?: SubjectStatus;
  assignedTeacherIds?: number[];
  assignedTeachers?: SubjectTeacherRef[];
  questionCount?: number;
  examCount?: number;
  resultCount?: number;
  chapterCount?: number;
  topicCount?: number;
  canHardDelete?: boolean;
  createdBy?: number | null;
  createdByName?: string | null;
  updatedBy?: number | null;
  updatedByName?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface BulkStudentImportCreatedRecord {
  id: number;
  rowNumber: number;
  fullName: string;
  studentCode: string;
  username: string;
  password: string;
  course: string;
  email: string;
  mobile: string;
  teacherName: string | null;
}

export interface BulkStudentImportErrorRecord {
  rowNumber: number;
  fullName: string;
  studentCode: string;
  errors: string[];
}

export interface BulkStudentImportResponse {
  createdCount: number;
  skippedCount: number;
  totalProcessed: number;
  createdStudents: BulkStudentImportCreatedRecord[];
  errors: BulkStudentImportErrorRecord[];
}

export interface TeacherSubjectSummary {
  id: number;
  name: string;
  code: string;
  description: string;
  course: string;
  iconKey: string;
  status: SubjectStatus;
  questionCount: number;
  examCount: number;
  completedAttempts: number;
  pendingExams: number;
  avgPercentage: number;
  avgAccuracy: number;
  isDirectlyAssigned: boolean;
}

export interface StudentSubjectSummary {
  id: number;
  name: string;
  code: string;
  description: string;
  course: string;
  iconKey: string;
  status: SubjectStatus;
  assignedTeachers: string[];
  completedExams: number;
  pendingExams: number;
  avgMarks: number;
  avgPercentage: number;
  accuracy: number;
  progressTrend: Array<{
    label: string;
    examTitle: string;
    percentage: number;
    accuracy: number;
  }>;
}

export interface TeacherRecord {
  id: number;
  userId: number;
  teacherCode: string;
  fullName: string;
  username: string;
  email: string;
  mobile: string;
  department: string;
  isActive: boolean;
  assignedStudentsCount: number;
  avgStudentScore: number;
  completedTestsCount: number;
  createdBy?: number | null;
  createdByName?: string | null;
  updatedByName?: string | null;
  createdAt: string;
}

export interface StudentRecord {
  id: number;
  userId: number;
  studentCode: string;
  fullName: string;
  username: string;
  course: string;
  email: string;
  mobile: string;
  isActive: boolean;
  teacherId: number | null;
  teacherName: string | null;
  teacherCode: string | null;
  testsCompleted: number;
  avgPercentage: number;
  latestPercentage: number | null;
  createdBy?: number | null;
  createdByName?: string | null;
  updatedByName?: string | null;
  createdAt: string;
}

export interface QuestionOption {
  optionKey: OptionKey;
  optionText: string;
}

export interface QuestionRecord {
  id: number;
  bankId: number | null;
  bankTitle?: string | null;
  subjectId: number;
  subjectName?: string;
  chapter: string;
  topic: string;
  difficulty: DifficultyLevel;
  questionNumber?: number | null;
  questionText: string;
  questionHtml?: string;
  imageUrl?: string;
  sectionName?: string;
  marks?: number;
  negativeMarks?: number;
  options: QuestionOption[];
  correctOption: OptionKey | null;
  explanation: string;
  explanationStatus?: 'approved' | 'pending' | 'rejected';
  explanationSource?: 'manual' | 'pdf' | 'html' | 'ai';
  isPublished: boolean;
  createdBy?: number | null;
  createdByName?: string | null;
  updatedBy?: number | null;
  updatedByName?: string | null;
  createdAt: string;
}

export interface ExtractedDraftQuestion {
  tempId: string;
  questionNumber: number;
  questionText: string;
  questionHtml?: string;
  imageUrl?: string;
  sectionName?: string;
  marks?: number;
  negativeMarks?: number;
  options: {
    A: string;
    B: string;
    C: string;
    D: string;
  };
  correctOption: OptionKey | null;
  explanation: string;
  explanationStatus?: 'approved' | 'pending' | 'rejected';
  explanationSource?: 'manual' | 'pdf' | 'html' | 'ai';
  warnings?: string[];
  subjectName: string;
  chapter: string;
  topic: string;
  difficulty: DifficultyLevel;
}

export interface BuiltInPdfItem {
  fileName: string;
  displayTitle: string;
  subjectName: string;
  seededQuestionsCount: number;
  bankId?: number | null;
}

export interface HtmlImportSummaryDto {
  totalDetected: number;
  mcqCount: number;
  verifiedAnswerKeyCount: number;
  missingAnswerKeyCount: number;
  errorCount: number;
  duplicateNumbers: number[];
  missingNumbers: number[];
  sectionsDetected: string[];
  sanitizedScriptsRemoved: number;
}

export interface HtmlImportHistoryRecord {
  id: number;
  examId: number | null;
  examName: string;
  originalFilename: string;
  subjectId: number | null;
  subjectName: string | null;
  chapter: string;
  testSeries: string;
  questionCount: number;
  verifiedKeysCount: number;
  importStatus: 'draft' | 'published' | 'needs_review';
  isExamPublished: boolean;
  importedByName: string;
  importedAt: string;
}

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  model?: string;
}

export interface QuestionBankRecord {
  id: number;
  title: string;
  fileName: string | null;
  subjectId: number | null;
  subjectName?: string | null;
  questionCount: number;
  createdAt: string;
}

export type ExamScheduleStatus = 'draft' | 'scheduled' | 'published' | 'cancelled';

export type AdminTestStatus =
  | 'Scheduled'
  | 'Published'
  | 'Active'
  | 'Completed'
  | 'Locked'
  | 'Cancelled';

export type StudentAttendanceStatus =
  | 'yet_to_attend'
  | 'in_progress'
  | 'completed'
  | 'absent';

export interface ExaminationRecord {
  id: number;
  title: string;
  description: string;
  subjectId: number;
  subjectName: string;
  durationMinutes: number;
  marksPerQuestion: number;
  totalMarks: number;
  negativeMarking: number;
  startDate: string;
  endDate: string;
  entryWindowMinutes?: number;
  entryDeadline?: string;
  enforceEntryWindow?: boolean;
  scheduleStatus?: ExamScheduleStatus;
  computedStatus?: AdminTestStatus;
  cancelledAt?: string | null;
  cancelReason?: string;
  assignmentType: 'all' | 'course' | 'selected';
  targetCourse: string | null;
  targetStudentIds?: number[];
  questionIds?: number[];
  isPublished: boolean;
  allowAnswerReview: boolean;
  questionCount: number;
  attemptCount?: number;
  avgPercentage?: number;
  totalAssigned?: number;
  attemptedCount?: number;
  inProgressCount?: number;
  completedCount?: number;
  absentCount?: number;
  yetToAttendCount?: number;
  canModifyBeforeStart?: boolean;
  createdBy?: number | null;
  createdByName?: string | null;
  updatedByName?: string | null;
  createdAt: string;
}

export interface ExamAttendanceStudentRow {
  studentId: number;
  studentCode: string;
  studentName: string;
  course: string;
  teacherName: string | null;
  attendanceStatus: StudentAttendanceStatus;
  joinedAt: string | null;
  markedAbsentAt: string | null;
  submittedAt: string | null;
  attemptId: number | null;
  marksObtained: number | null;
  totalMarks: number | null;
  percentage: number | null;
  accuracy: number | null;
  timeTakenSeconds: number | null;
  lockReason: string | null;
  isNewUserDayOneUnlock?: boolean;
  dayOneUnlockDeadlineIso?: string | null;
}

export interface ExamAttendanceReportResponse {
  serverTimeIso: string;
  exam: ExaminationRecord;
  summary: {
    totalAssigned: number;
    attemptedCount: number;
    inProgressCount: number;
    completedCount: number;
    absentCount: number;
    yetToAttendCount: number;
    avgPercentage: number;
  };
  students: ExamAttendanceStudentRow[];
}

export interface ResultSummary {
  attemptId: number;
  examId: number;
  examTitle: string;
  subjectName: string;
  studentId: number;
  studentName: string;
  studentCode: string;
  course: string;
  teacherId: number | null;
  teacherName: string | null;
  totalQuestions: number;
  correctCount: number;
  incorrectCount: number;
  skippedCount: number;
  marksObtained: number;
  totalMarks: number;
  percentage: number;
  accuracy: number;
  timeTakenSeconds: number;
  submittedAt: string;
  allowAnswerReview: boolean;
}

export interface TopicInsightItem {
  chapter: string;
  topic: string;
  subjectName: string;
  total: number;
  correct: number;
  incorrect: number;
  skipped: number;
  accuracy: number;
}

export interface SubjectBreakdownItem {
  subjectName: string;
  total: number;
  correct: number;
  incorrect: number;
  skipped: number;
  accuracy: number;
}

export interface QuestionAnswerBreakdown {
  questionId: number;
  questionOrder: number;
  questionText: string;
  questionHtml?: string;
  imageUrl?: string;
  sectionName?: string;
  subjectName: string;
  chapter: string;
  topic: string;
  difficulty: DifficultyLevel;
  options: QuestionOption[];
  selectedOption: OptionKey | null;
  correctOption: OptionKey | null;
  status: 'correct' | 'incorrect' | 'skipped';
  marksAwarded: number;
  explanation: string;
  explanationStatus?: 'approved' | 'pending' | 'rejected';
  isMarkedForReview: boolean;
}

export interface DetailedResultReport extends ResultSummary {
  negativeMarking: number;
  marksPerQuestion: number;
  durationMinutes: number;
  questions: QuestionAnswerBreakdown[];
  weakTopics?: TopicInsightItem[];
  strongTopics?: TopicInsightItem[];
  subjectBreakdown?: SubjectBreakdownItem[];
  improvementSuggestions?: string[];
}

export interface TeacherRemarkRecord {
  id: number;
  teacherId: number;
  teacherName: string;
  studentId: number;
  remark: string;
  createdAt: string;
}

export interface NotificationRecord {
  id: number;
  title: string;
  message: string;
  type: 'exam_assigned' | 'result_ready' | 'password_reset' | 'system';
  isRead: boolean;
  createdAt: string;
}

export interface ActivityLogRecord {
  id: number;
  actorUserId?: number | null;
  actorName: string;
  actorIdentifier?: string;
  actorRole: string;
  actionType?: string;
  action: string;
  module?: string;
  entityType?: string | null;
  entityId?: string | null;
  entityLabel?: string | null;
  details: string;
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
  ipAddress?: string;
  deviceInfo?: string;
  status?: 'success' | 'failed' | 'denied';
  restoreSnapshotId?: number | null;
  canRestore?: boolean;
  restoredAt?: string | null;
  restoredByName?: string | null;
  restoredEntityId?: string | null;
  createdAt: string;
}

export interface ActivityLogStats {
  totalLogs: number;
  todayCount: number;
  deletedCount: number;
  restorableCount: number;
  securityAlertsCount: number;
}

export interface ActivityLogsResponse {
  logs: ActivityLogRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  stats: ActivityLogStats;
  filters: {
    modules: string[];
    actionTypes: string[];
  };
}

export interface PasswordResetRequestRecord {
  id: number;
  usernameOrCode: string;
  role: UserRole;
  fullName: string | null;
  note: string;
  status: 'pending' | 'resolved';
  createdAt: string;
}

export interface ActiveExamQuestion {
  questionId: number;
  questionOrder: number;
  questionText: string;
  questionHtml?: string;
  imageUrl?: string;
  sectionName?: string;
  marks?: number;
  subjectName: string;
  chapter: string;
  topic: string;
  difficulty: DifficultyLevel;
  options: QuestionOption[];
  selectedOption: OptionKey | null;
  isMarkedForReview: boolean;
}

export interface ActiveExamSession {
  attemptId: number;
  examId: number;
  title: string;
  description: string;
  subjectName: string;
  durationMinutes: number;
  marksPerQuestion: number;
  totalMarks: number;
  negativeMarking: number;
  startedAt: string;
  expiresAt: string;
  remainingSeconds: number;
  questions: ActiveExamQuestion[];
}

export type ThemePresetId =
  | 'light-blue'
  | 'royal-blue'
  | 'navy-gold'
  | 'green-white'
  | 'purple-white'
  | 'custom';

export interface ThemeColors {
  primaryColor: string;
  secondaryColor: string;
  backgroundColor: string;
  sidebarColor: string;
  headerColor: string;
  buttonColor: string;
  buttonHoverColor: string;
  cardBackgroundColor: string;
  textColor: string;
  headingColor: string;
  borderColor: string;
  activeMenuColor: string;
  loginBackgroundColor: string;
}

export interface ApplicationBrandingSettings {
  appName: string;
  instituteName: string;
  tagline: string;
  loginPageTitle: string;
  footerText: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  sidebarLogoSize: number;
  loginLogoSize: number;
}

export interface BrandingConfig {
  application: ApplicationBrandingSettings;
  theme: ThemeColors & { presetId: ThemePresetId };
  updatedAt: string;
}

