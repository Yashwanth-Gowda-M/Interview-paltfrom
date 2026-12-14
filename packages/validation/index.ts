import { z } from 'zod';
import {
  DifficultyLevel,
  HiringDecisionStatus,
  InterviewStatus,
  PublishedQuestionStatus,
  QuestionStatus,
  QuestionType,
  RoleCode,
  ScoreAggregationMode,
} from '../shared-types/index.ts';

export const RequestOtpSchema = z.object({
  email: z.string().email().max(254).transform((v) => v.trim().toLowerCase()),
});

export const VerifyOtpSchema = z.object({
  email: z.string().email().max(254).transform((v) => v.trim().toLowerCase()),
  otp: z.string().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
  totpCode: z.string().regex(/^\d{6}$/).optional(),
  organizationId: z.string().min(1).optional(),
});

export const SwitchOrgSchema = z.object({
  organizationId: z.string().min(1),
});

export const BootstrapSetupSchema = z.object({
  organizationName: z.string().min(2).max(120),
  organizationSlug: z.string().min(2).max(80).regex(/^[a-z0-9-]+$/),
  industry: z.string().min(2).max(80).default('Technology'),
  timezone: z.string().min(2).max(60).default('UTC'),
  adminFullName: z.string().min(2).max(120),
  adminEmail: z.string().email().max(254).transform((v) => v.trim().toLowerCase()),
  adminTitle: z.string().max(120).default('Platform Administrator'),
});

export const UpdateProfileSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  title: z.string().max(120).optional(),
  timezone: z.string().min(2).max(60).optional(),
});

export const CreateOrganizationSchema = z.object({
  name: z.string().min(2).max(120),
  slug: z.string().min(2).max(80).regex(/^[a-z0-9-]+$/),
  industry: z.string().min(2).max(80).default('Technology'),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#1D4ED8'),
  timezone: z.string().min(2).max(60).default('UTC'),
  dataRetentionDays: z.number().int().min(30).max(3650).default(365),
});

export const UpdateOrganizationSchema = CreateOrganizationSchema.partial().extend({
  isActive: z.boolean().optional(),
  blindPanelEvaluation: z.boolean().optional(),
  recordingEnabled: z.boolean().optional(),
});

export const CreateDepartmentSchema = z.object({
  name: z.string().min(2).max(100),
  code: z.string().min(2).max(32),
  headUserId: z.string().optional(),
});

export const CreateUserSchema = z.object({
  email: z.string().email().max(254).transform((v) => v.trim().toLowerCase()),
  fullName: z.string().min(2).max(120),
  roleCode: z.nativeEnum(RoleCode),
  departmentId: z.string().optional(),
  title: z.string().max(120).optional(),
  timezone: z.string().default('UTC'),
});

export const CreateCustomRoleSchema = z.object({
  name: z.string().min(2).max(80),
  code: z.string().min(2).max(50).regex(/^[A-Z0-9_]+$/),
  description: z.string().max(300).optional(),
  permissions: z.array(z.string().min(3)).min(1),
});

export const CreateCandidateSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email().max(254).transform((v) => v.trim().toLowerCase()),
  phone: z.string().max(40).optional(),
  currentDesignation: z.string().max(120).optional(),
  totalExperienceYears: z.number().min(0).max(60).default(0),
  relevantExperienceYears: z.number().min(0).max(60).default(0),
  appliedJobId: z.string().optional(),
  skills: z.array(z.string().max(60)).default([]),
  resumeSummary: z.string().max(15000).optional(),
  recruiterRemarks: z.string().max(4000).optional(),
  retentionDays: z.number().int().min(30).max(3650).default(365),
});

export const UpdateCandidateSchema = CreateCandidateSchema.partial().extend({
  finalHiringStatus: z.nativeEnum(HiringDecisionStatus).optional(),
});

export const CreateJobProfileSchema = z.object({
  jobCode: z.string().min(2).max(40),
  title: z.string().min(2).max(150),
  departmentId: z.string().optional(),
  description: z.string().min(10).max(10000),
  requiredExperienceYears: z.number().min(0).max(40).default(2),
  mandatorySkills: z.array(z.string().max(60)).default([]),
  optionalSkills: z.array(z.string().max(60)).default([]),
  requiredTechnologies: z.array(z.string().max(60)).default([]),
  interviewRoundsConfig: z
    .array(
      z.object({
        name: z.string().min(2).max(80),
        durationMinutes: z.number().int().min(15).max(240),
        passingScore: z.number().min(0).max(100),
        weightage: z.number().min(0).max(100),
        mandatory: z.boolean().default(true),
      }),
    )
    .default([]),
  overallPassingScore: z.number().min(0).max(100).default(70),
  selectionCriteriaId: z.string().optional(),
  isTemplate: z.boolean().default(false),
  status: z.enum(['Open', 'Draft', 'Paused', 'Closed']).default('Open'),
});

export const UpdateJobProfileSchema = CreateJobProfileSchema.partial();

export const CreateQuestionSchema = z.object({
  title: z.string().min(3).max(240),
  description: z.string().min(5).max(15000),
  domain: z.string().min(2).max(100),
  jobRole: z.string().min(2).max(100),
  module: z.string().min(1).max(100),
  topic: z.string().min(1).max(100),
  subtopic: z.string().max(100).default('General'),
  technology: z.string().max(80).default('General'),
  technologyVersion: z.string().max(40).default('Latest'),
  difficulty: z.nativeEnum(DifficultyLevel),
  experienceLevel: z.string().min(2).max(60).default('Mid-Senior'),
  questionType: z.nativeEnum(QuestionType),
  expectedAnswer: z.string().min(1).max(15000),
  alternativeAnswers: z.array(z.string().max(5000)).default([]),
  evaluationRubric: z.string().min(1).max(10000),
  maxMarks: z.number().positive().max(1000).default(10),
  weightage: z.number().positive().max(100).default(1),
  expectedDurationSeconds: z.number().int().min(30).max(7200).default(300),
  priority: z.enum(['Low', 'Medium', 'High', 'Critical']).default('Medium'),
  tags: z.array(z.string().max(50)).default([]),
  isMandatory: z.boolean().default(false),
  isCritical: z.boolean().default(false),
  codeSnippet: z.string().max(20000).optional(),
  codeLanguage: z.string().max(40).optional(),
  status: z.nativeEnum(QuestionStatus).default(QuestionStatus.ACTIVE),
});

export const UpdateQuestionSchema = CreateQuestionSchema.partial();

export const BulkImportQuestionsSchema = z.object({
  rows: z.array(CreateQuestionSchema).min(1).max(1000),
  skipDuplicates: z.boolean().default(true),
  batchId: z.string().optional(),
});

export const CreateQuestionCollectionSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(1000).optional(),
  jobRole: z.string().max(100).optional(),
  questionIds: z.array(z.string()).default([]),
});

export const CreateInterviewSchema = z.object({
  title: z.string().min(3).max(200),
  candidateId: z.string().min(1),
  jobId: z.string().min(1),
  roundName: z.string().min(2).max(100).default('Technical Round 1'),
  roundOrder: z.number().int().min(1).max(20).default(1),
  scheduledAtUtc: z.string().min(10),
  durationMinutes: z.number().int().min(15).max(300).default(60),
  timezone: z.string().min(2).max(60).default('UTC'),
  interviewerIds: z.array(z.string().min(1)).min(1),
  leadInterviewerId: z.string().optional(),
  questionCollectionId: z.string().optional(),
  selectionCriteriaId: z.string().optional(),
  aggregationMode: z.nativeEnum(ScoreAggregationMode).default(ScoreAggregationMode.AVERAGE),
  blindEvaluation: z.boolean().default(false),
  sendInvitation: z.boolean().default(true),
});

export const UpdateInterviewSchema = CreateInterviewSchema.partial();

export const InterviewTemplateSchema = z.object({
  name: z.string().min(2).max(140),
  jobRole: z.string().min(2).max(100),
  defaultDurationMinutes: z.number().int().min(15).max(240).default(60),
  rounds: z
    .array(
      z.object({
        name: z.string().min(2).max(80),
        durationMinutes: z.number().int().min(15).max(240),
        passingScore: z.number().min(0).max(100),
        weightage: z.number().min(0).max(100),
      }),
    )
    .min(1),
});

export const UpdateInterviewStatusSchema = z.object({
  status: z.nativeEnum(InterviewStatus),
  reason: z.string().max(500).optional(),
  scheduledAtUtc: z.string().optional(),
});

export const PublishQuestionSchema = z.object({
  questionId: z.string().optional(),
  customQuestion: z
    .object({
      title: z.string().min(3).max(240),
      description: z.string().min(3).max(10000),
      module: z.string().default('General'),
      topic: z.string().default('General'),
      questionType: z.nativeEnum(QuestionType).default(QuestionType.OPEN_ENDED),
      difficulty: z.nativeEnum(DifficultyLevel).default(DifficultyLevel.INTERMEDIATE),
      expectedAnswer: z.string().default('Interviewer discretion'),
      evaluationRubric: z.string().default('Evaluate clarity, accuracy, and depth.'),
      maxMarks: z.number().positive().default(10),
      expectedDurationSeconds: z.number().int().min(30).max(3600).default(300),
      isMandatory: z.boolean().default(false),
      isCritical: z.boolean().default(false),
    })
    .optional(),
  mode: z.enum(['publish_now', 'queue']).default('publish_now'),
  isMandatory: z.boolean().optional(),
  parentPublishedId: z.string().optional(),
});

export const UpdateDeliveryStatusSchema = z.object({
  status: z.nativeEnum(PublishedQuestionStatus),
  extendSeconds: z.number().int().min(30).max(1800).optional(),
});

export const SubmitCandidateAnswerSchema = z.object({
  publishedQuestionId: z.string().min(1),
  answerText: z.string().max(30000).default(''),
  codeContent: z.string().max(100000).optional(),
  codeLanguage: z.string().max(40).optional(),
  isFinal: z.boolean().default(false),
});

export const SaveQuestionEvaluationSchema = z.object({
  publishedQuestionId: z.string().min(1),
  outcomeType: z.enum([
    'Evaluated',
    'Partially Answered',
    'Incorrect',
    'Unanswered',
    'Skipped',
    'Timed Out',
    'Withdrawn',
    'Awaiting Evaluation',
  ]),
  awardedMarks: z.number().min(0).max(1000),
  technicalAccuracy: z.number().min(0).max(10).default(0),
  conceptualUnderstanding: z.number().min(0).max(10).default(0),
  problemSolving: z.number().min(0).max(10).default(0),
  practicalKnowledge: z.number().min(0).max(10).default(0),
  communication: z.number().min(0).max(10).default(0),
  answerCompleteness: z.number().min(0).max(10).default(0),
  comments: z.string().max(5000).default(''),
  strengths: z.string().max(3000).default(''),
  weaknesses: z.string().max(3000).default(''),
  improvementAreas: z.string().max(3000).default(''),
  isDraft: z.boolean().default(false),
  modificationReason: z.string().max(500).optional(),
});

export const SubmitInterviewerScorecardSchema = z.object({
  recommendation: z.enum(['Strong Hire', 'Hire', 'Hold', 'No Hire']),
  overallRemarks: z.string().max(5000).default(''),
  lockScorecard: z.boolean().default(true),
});

export const CreateSelectionCriteriaSchema = z.object({
  name: z.string().min(2).max(140),
  jobRole: z.string().min(2).max(100),
  overallPassingScore: z.number().min(0).max(100),
  minimumEvaluatedQuestions: z.number().int().min(1).max(100).default(3),
  minimumAssessmentCoveragePct: z.number().min(0).max(100).default(60),
  maxFailedCriticalQuestions: z.number().int().min(0).max(20).default(0),
  skippedDenominatorPolicy: z.enum(['include_in_denominator', 'exclude_withdrawn_only']).default('exclude_withdrawn_only'),
  moduleRules: z
    .array(
      z.object({
        moduleName: z.string().min(1).max(100),
        weightage: z.number().min(0).max(100),
        minimumScore: z.number().min(0).max(100),
        mandatory: z.boolean().default(false),
      }),
    )
    .min(1),
  additionalRules: z
    .array(
      z.object({
        id: z.string().min(1),
        ruleType: z.string().min(2),
        label: z.string().min(2),
        target: z.string().optional(),
        operator: z.enum(['>=', '<=', '==', 'in']),
        requiredValue: z.union([z.number(), z.string(), z.array(z.string())]),
        logicalGroup: z.enum(['AND', 'OR']).default('AND'),
        orGroupId: z.string().optional(),
        isMandatoryCoverage: z.boolean().optional(),
      }),
    )
    .default([]),
});

export const HiringDecisionSchema = z.object({
  decision: z.nativeEnum(HiringDecisionStatus),
  remarks: z.string().min(3).max(5000),
  overrideReason: z.string().max(2000).optional(),
  notifyCandidate: z.boolean().default(false),
});
