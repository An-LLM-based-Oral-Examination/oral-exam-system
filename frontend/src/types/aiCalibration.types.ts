export type CalibrationScope = 'official' | 'in_class' | 'all'

export interface CalibrationFilterOption {
  id: string
  code: string
  name: string
}

export interface AiCalibrationSummary {
  totalAuditedSamples: number
  officialSampleCount: number
  inClassSampleCount: number
  qwk: number | null
  mae: number
  meanBias: number
  overrideRate: number
  agreementWithin05Rate: number
  agreementWithin10Rate: number
  suspiciousRate: number
}

export interface ConfidenceCalibrationBucket {
  bucketKey: 'high' | 'medium' | 'low' | 'unknown' | string
  label: string
  minConfidence: number | null
  maxConfidence: number | null
  sampleCount: number
  mae: number
  overrideRate: number
}

export interface CalibrationScatterPoint {
  submissionId: string
  scope: 'official' | 'in_class' | string
  courseId: string
  courseCode: string
  questionId: string
  questionPreview: string
  aiScore: number
  finalScore: number
  diff: number
  absDiff: number
  confidenceScore: number | null
  isSuspicious: boolean
  overrideReason: string | null
  auditedAtUtc: string
}

export interface CriterionDriftItem {
  criterionId: string
  criterionName: string
  sampleCount: number
  mae: number
  meanBias: number
}

export interface RubricDriftAlert {
  questionId: string
  scope: 'official' | 'in_class' | string
  courseId: string
  courseCode: string
  questionPreview: string
  sampleCount: number
  mae: number
  meanBias: number
  overrideRate: number
  severity: 'critical' | 'warning' | string
  topOverrideReasons: string[]
  criterionDrifts: CriterionDriftItem[]
}

export interface AiCalibrationResponse {
  effectiveScope: CalibrationScope
  qwkSampleThreshold: number
  driftSampleThreshold: number
  availableSemesters: CalibrationFilterOption[]
  availableCourses: CalibrationFilterOption[]
  summary: AiCalibrationSummary
  confidenceBuckets: ConfidenceCalibrationBucket[]
  scatterPoints: CalibrationScatterPoint[]
  rubricDriftAlerts: RubricDriftAlert[]
}

export interface AiCalibrationQueryParams {
  semesterId?: string
  courseId?: string
  scope?: CalibrationScope
}

export interface GoldenRubricCriterion {
  criterionName: string
  maxScore: number
  description: string | null
}

export interface GoldenCalibrationItem {
  sampleId: string
  scope: string
  courseCode: string
  questionId: string
  questionContent: string
  sampleAnswer: string | null
  rubricCriteria: GoldenRubricCriterion[]
  studentTranscript: string
  aiScore: number
  finalScore: number
  aiConfidenceScore: number | null
  overrideReason: string | null
  auditedAtUtc: string
}

export interface GoldenCalibrationExport {
  exportedAtUtc: string
  schemaVersion: string
  effectiveScope: CalibrationScope
  totalItems: number
  items: GoldenCalibrationItem[]
}

export interface GoldenCalibrationExportQueryParams extends AiCalibrationQueryParams {
  maxItems?: number
}
