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
}

export interface Subject {
  id: number;
  name: string;
  code: string;
  description: string | null;
  questionCount?: number;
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
  options: QuestionOption[];
  correctOption: OptionKey | null;
  explanation: string;
  isPublished: boolean;
  createdAt: string;
}

export interface ExtractedDraftQuestion {
  tempId: string;
  questionNumber: number;
  questionText: string;
  options: {
    A: string;
    B: string;
    C: string;
    D: string;
  };
  correctOption: OptionKey | null;
  explanation: string;
  subjectName: string;
  chapter: string;
  topic: string;
  difficulty: DifficultyLevel;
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
  assignmentType: 'all' | 'course' | 'selected';
  targetCourse: string | null;
  targetStudentIds?: number[];
  isPublished: boolean;
  allowAnswerReview: boolean;
  questionCount: number;
  attemptCount?: number;
  avgPercentage?: number;
  createdAt: string;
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

export interface QuestionAnswerBreakdown {
  questionId: number;
  questionOrder: number;
  questionText: string;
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
  isMarkedForReview: boolean;
}

export interface DetailedResultReport extends ResultSummary {
  negativeMarking: number;
  marksPerQuestion: number;
  durationMinutes: number;
  questions: QuestionAnswerBreakdown[];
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
  actorName: string;
  actorRole: string;
  action: string;
  details: string;
  createdAt: string;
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
