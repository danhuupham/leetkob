export type UserRole = 'admin' | 'ta' | 'student';

export interface ClassDetail {
  id: number;
  code: string;
  title: string;
}

export interface MeResponse {
  id: number;
  name: string;
  email?: string | null;
  role: UserRole;
  classes: number[];
  classDetails?: ClassDetail[];
}

export interface LoginResponse {
  token: string;
  expiresAt: string;
  user: MeResponse;
}

export interface VersionInfo {
  name: string;
  version: string;
  commit: string;
  nodeVersion: string;
}

export interface ClassSummary {
  id: number;
  code: string;
  title: string;
  createdAt: string;
  staffCount: number;
  studentCount: number;
  inviteCode?: string;
}

export interface ClassMember {
  id: number;
  name: string;
  email: string | null;
  role: UserRole;
}

export interface ClassRosterResponse {
  classId: number;
  code: string;
  title: string;
  staff: ClassMember[];
  students: ClassMember[];
}

export interface StudentLatestSummary {
  id: number;
  judgeStatus: 'queued' | 'running' | 'done';
  testVerdict: string;
  submittedAt: string;
  mark?: number;
}

export interface LabSummary {
  id: number;
  classId: number;
  classCode: string;
  classTitle: string;
  title: string;
  deadlineAt: string;
  deadlinePassed: boolean;
  publishedAt: string | null;
  cpuLimitSec: number;
  memoryLimitMb: number;
  constraintCount: number;
  costSpentUsd?: number;
  submissionCount?: number;
  pendingReviews?: number;
  latestSubmission?: StudentLatestSummary | null;
}

export interface LabConstraint {
  code: string;
  text: string;
  deduction: number;
}

export interface LabTestCase {
  input: string;
  expectedOutput: string;
}

export interface LabDetail {
  id: number;
  classId: number;
  classCode?: string;
  classTitle?: string;
  title: string;
  statement: string;
  deadlineAt: string;
  deadlinePassed?: boolean;
  publishedAt: string | null;
  cpuLimitSec: number;
  memoryLimitMb: number;
  costSpentUsd?: number;
  reviewNotice: string;
  constraints: LabConstraint[];
}

export interface EvidenceLine {
  line: number;
  text: string;
}

export interface SingleTestResult {
  ordinal: number;
  verdict: string;
}

export interface ConfirmedDeduction {
  constraintCode: string;
  text: string;
  deduction: number;
  evidence: EvidenceLine[];
}

export interface ConstraintVerdictItem {
  verdictId: number;
  constraintCode: string;
  ruleText?: string | null;
  text?: string | null;
  deduction: number | null;
  verdict: 'pass' | 'violation' | 'unsure';
  source: 'hard_rule' | 'model' | 'ta_override';
  unsureReason: string | null;
  evidence: EvidenceLine[];
  rationale: string | null;
  queuedForReview?: boolean;
  taDecision: 'pass' | 'violation' | null;
}

export interface QueueItem {
  id: number;
  verdictId?: number;
  student: string;
  verdict: string;
  decision: string | null;
  constraintCode?: string;
  ruleText?: string;
  deduction?: number;
  source?: 'hard_rule' | 'model' | 'ta_override';
  unsureReason?: string | null;
  evidence?: EvidenceLine[];
  rationale?: string | null;
  queuedForReview?: boolean;
  taDecision?: 'pass' | 'violation' | null;
}

export interface CountedSubmission {
  id: number;
  student: string;
  judgeStatus: 'queued' | 'running' | 'done';
  jobStatus: 'queued' | 'running' | 'done' | 'failed' | null;
  testVerdict: string;
  manualMark?: number | null;
  submittedAt: string;
  verdicts: ConstraintVerdictItem[];
}

export interface QueueResponse {
  lab: number;
  publishedAt: string | null;
  costSpentUsd: number;
  items: QueueItem[];
  submissions: CountedSubmission[];
  supersededSubmissions?: CountedSubmission[];
}

export interface AppealSummary {
  id: number;
  submissionId?: number;
  labId?: number;
  studentId?: number;
  student?: string;
  reason: string;
  status: 'open' | 'upheld' | 'dismissed';
  decisionReason: string | null;
  decidedBy?: string | null;
  decidedAt: string | null;
  createdAt: string;
  currentMark?: number;
  hasManualMark?: boolean;
  deductions?: Array<{ constraintCode: string; text: string; deduction: number }>;
  manualReason?: string | null;
}

export interface DiffLineItem {
  type: 'context' | 'add' | 'remove';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface SubmissionDiffResponse {
  submissionId: number;
  previousSubmissionId: number | null;
  hasPrevious: boolean;
  summary: {
    added: number;
    removed: number;
    unchanged: number;
  };
  lines: DiffLineItem[];
}

export interface SubmissionEventPayload {
  id: number;
  labId: number;
  judgeStatus: 'queued' | 'running' | 'done';
  status: 'queued' | 'running' | 'done';
  jobStatus: 'queued' | 'running' | 'done' | 'failed' | null;
  testVerdict: string;
  testResults: SingleTestResult[];
  submittedAt: string;
}

export interface OpsSloAlert {
  id: string;
  severity: 'warning' | 'critical';
  metric: string;
  value: number;
  threshold: number;
  message: string;
}

export interface OpsSloDefinition {
  id: string;
  name: string;
  objective: string;
  thresholdLabel: string;
}

export interface OpsAlertEvent {
  id: number;
  alertId: string;
  sloName: string;
  severity: 'warning' | 'critical';
  status: 'firing' | 'resolved';
  observedValue: number;
  thresholdValue: number;
  detail: string;
  traceId: string | null;
  firedAt: string;
}

export interface OpsLabSpendEntry {
  labId: number;
  title: string;
  costSpentUsd: number;
  capUsd: number;
  pctOfCap: number;
}

export interface OpsMetricsResponse {
  windowSec: number;
  totalRequests: number;
  requestsPerMin: number;
  requestsByClass: {
    '2xx': number;
    '3xx': number;
    '4xx': number;
    '5xx': number;
  };
  errorRate5xx: number;
  latencyMs: {
    p50: number;
    p95: number;
    p99: number;
  };
  dbMetrics: {
    judgeQueueDepth: number;
    runningJobs: number;
    failedJobs: number;
    oldestQueuedJobAgeSec: number;
    judgeLatencyMs: {
      p50: number;
      p95: number;
      p99: number;
      sampleCount: number;
    };
    recentJudgeLatency15mMs: {
      p50: number;
      p95: number;
      sampleCount: number;
    };
    sandboxLatencyMs: {
      p50: number;
      p95: number;
      sampleCount: number;
    };
    modelCallsTotal: number;
    modelCallsOk: number;
    modelCallsError: number;
    modelCallsTimeout: number;
    modelCallsCostCapped: number;
    modelLatencyMs: {
      avg: number;
      p50: number;
      p95: number;
    };
    modelCostUsd: number;
    modelCostCapPerLabUsd: number;
    verdictsTotal: number;
    verdictsUnsure: number;
    unsureShare: number;
    labSpend: OpsLabSpendEntry[];
  };
  sloDefinitions: OpsSloDefinition[];
  alerts: OpsSloAlert[];
  alertHistory: OpsAlertEvent[];
}

export interface OpsLogEntry {
  id: number;
  ts: string;
  level: string;
  service: string;
  traceId: string | null;
  submissionId: number | null;
  method: string | null;
  path: string | null;
  status: number | null;
  durationMs: number | null;
  event: string;
  meta: Record<string, unknown>;
}

export interface OpsTraceResponse {
  traceId: string | null;
  submissionId?: number;
  labId?: number;
  judgeStatus?: string;
  testVerdict?: string;
  submittedAt?: string;
  spans: Array<{
    id: number;
    traceId: string;
    submissionId: number | null;
    spanName: string;
    service: string;
    status: string;
    durationMs: number;
    meta: Record<string, unknown>;
    createdAt: string;
  }>;
  logs: OpsLogEntry[];
}

export interface GradeAdjustmentRecord {
  id: number;
  appealId: number | null;
  actor: string;
  oldMark: number | null;
  newMark: number;
  reason: string;
  createdAt: string;
}

export interface SubmissionRecord {
  id: number;
  labId: number;
  judgeStatus: 'queued' | 'running' | 'done';
  status?: 'queued' | 'running' | 'done';
  jobStatus: 'queued' | 'running' | 'done' | 'failed' | null;
  counted: boolean;
  testVerdict: string;
  testResults: SingleTestResult[];
  submittedAt: string;
  code?: string;
  student?: string;
  studentId?: number;
  mark?: number;
  deductions?: ConfirmedDeduction[];
  manualReason?: string;
  appeal?: AppealSummary | null;
  adjustments?: GradeAdjustmentRecord[];
  constraintVerdicts?: ConstraintVerdictItem[];
}

export interface LabSubmissionsResponse {
  labId: number;
  publishedAt: string | null;
  submissions: SubmissionRecord[];
}

export interface ProblemDetail {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  pending?: number;
  deadlineAt?: string;
}
