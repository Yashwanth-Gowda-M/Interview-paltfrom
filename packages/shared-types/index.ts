export enum RoleCode {
  SUPER_ADMIN = 'SUPER_ADMIN',
  ORG_ADMIN = 'ORG_ADMIN',
  HR_RECRUITER = 'HR_RECRUITER',
  HIRING_MANAGER = 'HIRING_MANAGER',
  INTERVIEWER = 'INTERVIEWER',
  CANDIDATE = 'CANDIDATE',
  AUDITOR = 'AUDITOR',
}

export enum QuestionType {
  DEFINITION = 'Definition',
  CONCEPTUAL = 'Conceptual',
  SCENARIO_BASED = 'Scenario-based',
  TROUBLESHOOTING = 'Troubleshooting',
  CRITICAL_THINKING = 'Critical thinking',
  PRACTICAL = 'Practical',
  CODING = 'Coding',
  MULTIPLE_CHOICE = 'Multiple choice',
  MULTIPLE_SELECT = 'Multiple select',
  TRUE_OR_FALSE = 'True or false',
  ARCHITECTURE_DESIGN = 'Architecture design',
  SYSTEM_DESIGN = 'System design',
  BEHAVIORAL = 'Behavioral',
  MANAGERIAL = 'Managerial',
  OPEN_ENDED = 'Open-ended',
}

export enum DifficultyLevel {
  BEGINNER = 'Beginner',
  INTERMEDIATE = 'Intermediate',
  ADVANCED = 'Advanced',
  EXPERT = 'Expert',
}

export enum QuestionStatus {
  DRAFT = 'Draft',
  UNDER_REVIEW = 'Under Review',
  APPROVED = 'Approved',
  ACTIVE = 'Active',
  INACTIVE = 'Inactive',
  ARCHIVED = 'Archived',
}

export enum InterviewStatus {
  DRAFT = 'Draft',
  SCHEDULED = 'Scheduled',
  WAITING = 'Waiting',
  IN_PROGRESS = 'In Progress',
  PAUSED = 'Paused',
  COMPLETED = 'Completed',
  CANCELLED = 'Cancelled',
  RESCHEDULED = 'Rescheduled',
  NO_SHOW = 'No Show',
  EVALUATION_PENDING = 'Evaluation Pending',
  DECISION_PENDING = 'Decision Pending',
  CLOSED = 'Closed',
}

export enum PublishedQuestionStatus {
  QUEUED = 'Queued',
  PUBLISHED = 'Published',
  ACKNOWLEDGED = 'Acknowledged',
  ANSWERING = 'Answering',
  ANSWERED = 'Answered',
  SKIPPED = 'Skipped',
  WITHDRAWN = 'Withdrawn',
  EVALUATED = 'Evaluated',
}

export enum AnswerOutcomeType {
  EVALUATED = 'Evaluated',
  INCORRECT = 'Incorrect',
  UNANSWERED = 'Unanswered',
  SKIPPED = 'Skipped',
  WITHDRAWN = 'Withdrawn',
  AWAITING_EVALUATION = 'Awaiting Evaluation',
}

export enum EvaluationResultStatus {
  CLEARED = 'Cleared',
  NOT_CLEARED = 'Not Cleared',
  ON_HOLD = 'On Hold',
  INSUFFICIENT_ASSESSMENT = 'Insufficient Assessment',
  EVALUATION_PENDING = 'Evaluation Pending',
  MANUAL_REVIEW_REQUIRED = 'Manual Review Required',
}

export enum HiringDecisionStatus {
  SELECTED = 'Selected',
  REJECTED = 'Rejected',
  ON_HOLD = 'On Hold',
  ADDITIONAL_ROUND_REQUIRED = 'Additional Round Required',
  DECISION_PENDING = 'Decision Pending',
  WITHDRAWN = 'Withdrawn',
}

export enum ScoreAggregationMode {
  AVERAGE = 'average',
  WEIGHTED = 'weighted',
  LEAD = 'lead',
  CONSENSUS = 'consensus',
  HIRING_MANAGER_APPROVED = 'hm_approved',
}

export type PermissionCode =
  | 'platform:manage'
  | 'org:read'
  | 'org:write'
  | 'user:read'
  | 'user:write'
  | 'role:write'
  | 'candidate:read'
  | 'candidate:write'
  | 'candidate:pii'
  | 'job:read'
  | 'job:write'
  | 'question:read'
  | 'question:write'
  | 'question:approve'
  | 'question:import'
  | 'interview:read'
  | 'interview:write'
  | 'interview:conduct'
  | 'interview:join_candidate'
  | 'assessment:read'
  | 'assessment:write'
  | 'assessment:reopen'
  | 'criteria:read'
  | 'criteria:write'
  | 'evaluation:run'
  | 'decision:write'
  | 'scorecard:read'
  | 'report:export'
  | 'analytics:read'
  | 'notification:read'
  | 'notification:send'
  | 'audit:read';

export interface ApiMeta {
  correlationId: string;
  timestamp: string;
  service?: string;
  page?: number;
  pageSize?: number;
  total?: number;
  totalPages?: number;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta: ApiMeta;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  meta: ApiMeta;
}

export interface AuthenticatedContext {
  userId: string;
  email: string;
  fullName: string;
  sessionId: string;
  organizationId: string;
  organizationName: string;
  roleCode: RoleCode;
  permissions: PermissionCode[];
  isSuperAdmin: boolean;
  mfaEnabled: boolean;
  memberships: Array<{
    organizationId: string;
    organizationName: string;
    organizationSlug: string;
    roleCode: RoleCode;
    roleName: string;
    departmentName?: string;
  }>;
}

export interface GradingRange {
  grade: string;
  minPercentage: number;
  maxPercentage: number;
  inclusiveMax: boolean;
  label: string;
}

export interface SelectionModuleRule {
  moduleName: string;
  weightage: number;
  minimumScore: number;
  mandatory: boolean;
}

export interface SelectionRuleDefinition {
  id: string;
  ruleType:
    | 'MIN_OVERALL_SCORE'
    | 'MIN_MODULE_SCORE'
    | 'MIN_TOPIC_SCORE'
    | 'MIN_ROUND_SCORE'
    | 'MANDATORY_SKILL_SCORE'
    | 'MANDATORY_QUESTION_SCORE'
    | 'CRITICAL_QUESTION_SCORE'
    | 'MIN_EVALUATED_QUESTIONS'
    | 'MIN_ASSESSMENT_COVERAGE'
    | 'MAX_FAILED_CRITICAL_QUESTIONS'
    | 'MIN_COMMUNICATION_SCORE'
    | 'MIN_PRACTICAL_SCORE'
    | 'MIN_TECHNICAL_SCORE'
    | 'INTERVIEWER_RECOMMENDATION'
    | 'MANDATORY_ROUND_CLEARANCE';
  label: string;
  target?: string;
  operator: '>=' | '<=' | '==' | 'in';
  requiredValue: number | string | string[];
  logicalGroup: 'AND' | 'OR';
  orGroupId?: string;
  isMandatoryCoverage?: boolean;
}

export interface RuleEvaluationTrace {
  ruleId: string;
  ruleType: string;
  label: string;
  target?: string;
  logicalGroup: 'AND' | 'OR';
  requiredValue: string;
  actualValue: string;
  passed: boolean;
  reason?: string;
}
