/**
 * Compatibility barrel re-exporting domain types generated from contracts/openapi.json.
 * Regenerate source types with `npm run openapi:gen` (verified by `npm run openapi:check`).
 */

import type { components, operations } from './openapi.generated'

type Schemas = components['schemas']
type AnalyticsQuery = NonNullable<operations['get_analytics']['parameters']['query']>

// ---- Generated Enum / Union Types ----

export type ErrorCode = Schemas['ErrorCode']
export type EventType = Schemas['EventType']
export type NotificationEvent = Schemas['Notification']
export type AutoScheduleOutcome = Schemas['AutoScheduleOutcome']
export type Gpu = Schemas['Gpu']
export type DeploymentState = Schemas['DeploymentState']
export type StageName = Schemas['StageName']
export type StageStatus = Schemas['Stage']['status']
export type Kind = Schemas['Kind']
export type SessionState = Schemas['SessionState']
export type TaskState = Schemas['TaskState']
export type LogLevel = Schemas['Log']['level']
export type HealthStatus = Schemas['Health']['status']
export type HealthProvider = Schemas['Health']['provider']
export type AccountStatus = Schemas['Account']['status']
export type RateSource = Schemas['Rate']['source']
export type MetricsSource = Schemas['Metrics']['source']
export type SessionOwnership = Schemas['Session']['ownership']
export type SessionWatchdog = Schemas['Session']['watchdog']
export type SessionAccess = Schemas['Session']['access']
export type PreflightProvider = Schemas['Preflight']['provider']
export type AuthMethod = Schemas['AuthSessionStatus']['method']
export type AnalyticsGroupBy = NonNullable<AnalyticsQuery['group_by']>
export type AnalyticsMetric = NonNullable<AnalyticsQuery['metric']>

// ---- Generated Domain & API Models ----

export type ApiErrorBody = Omit<Schemas['Error'], 'retry_after_seconds'> & {
  retry_after_seconds?: Schemas['Error']['retry_after_seconds']
}
export type Log = Schemas['Log']
export type WsEventFrame = Schemas['Event']
export type Health = Schemas['Health']
export type Rate = Schemas['Rate']
export type Account = Schemas['Account']
export type Candidate = Schemas['Candidate']
export type Policy = Schemas['Policy']
export type Hardware = Schemas['Hardware']
export type Metrics = Schemas['Metrics']
export type Session = Schemas['Session']
export type Task = Schemas['Task']
export type PluginSpec = Schemas['Plugin']
export type Stage = Schemas['Stage']
export type DeploymentPlan = Schemas['DeploymentPlan']
export type Deployment = Schemas['Deployment']
export type Dashboard = Schemas['Dashboard']
export type Settings = Schemas['Settings']
export type Telegram = Schemas['Telegram']
export type HistoryItem = Schemas['History']
export type Bucket = Schemas['Bucket']
export type OAuthStartResponse = Schemas['OAuth']
export type OAuthExchangeRequest = Schemas['Exchange']
export type Ack = Schemas['Ack']
export type Preflight = Schemas['Preflight']
export type AttemptRecord = Schemas['AttemptRecord']
export type AutoSchedule = Schemas['AutoSchedule']
export type AutoScheduleInput = Schemas['AutoScheduleInput']
export type DeployRequest = Schemas['Deploy']
export type RedeployRequest = {
  session_id?: Schemas['Redeploy']['session_id']
}
export type ExtendRequest = Schemas['Extend']
export type AdjustWaitRequest = Omit<Schemas['AdjustWait'], 'timezone'> & {
  timezone?: Schemas['AdjustWait']['timezone']
}
export type ToggleRequest = Schemas['Toggle']
export type AuthSessionStatus = Schemas['AuthSessionStatus']
export type PasskeySummary = Schemas['PasskeySummary']
export type PasskeyOptions = Schemas['PasskeyOptions']

export type ScalarParamValue = string | number | boolean

export interface JsonSchemaProperty {
  type?: 'string' | 'integer' | 'number' | 'boolean'
  title?: string
  description?: string
  default?: ScalarParamValue
  enum?: ScalarParamValue[]
  pattern?: string
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  'x-enum-labels'?: Record<string, string>
  'x-pattern-hint'?: string
  'x-placeholder'?: string
  'x-unit'?: string
}

export interface JsonSchemaObject {
  type?: 'object'
  title?: string
  additionalProperties?: boolean
  required?: string[]
  properties?: Record<string, JsonSchemaProperty>
}

export type PluginSchema = Omit<Schemas['PluginSchema'], 'parameters_schema'> & {
  parameters_schema: JsonSchemaObject
}

export type TemplateInput = Omit<Schemas['TemplateInput'], 'parameters'> & {
  parameters: Record<string, ScalarParamValue>
}

export type Template = Omit<Schemas['Template'], 'parameters'> & {
  parameters: Record<string, ScalarParamValue>
}

export type ScheduleRequest = Omit<Schemas['Schedule'], 'policy' | 'template_id'> & {
  policy?: Schemas['Schedule']['policy']
  template_id?: Schemas['Schedule']['template_id']
}

// ---- Query Parameter Types ----

export interface PluginSchemasParams {
  kind?: Kind
  limit?: number
  offset?: number
}

export interface HistoryQueryParams {
  limit?: number
  offset?: number
  from?: string
  to?: string
  gpu?: Gpu
  status?: TaskState
}

export interface AnalyticsQueryParams {
  group_by: AnalyticsGroupBy
  from?: string
  to?: string
  limit?: number
  offset?: number
  metric?: AnalyticsMetric
  timezone?: string
  gpu?: Gpu
}

// ---- Frontend-only Utility Types ----

export type ConnectionState = 'connected' | 'reconnecting' | 'disconnected' | 'auth_failed'

export type WsCloseReason =
  | 'auth_expired'
  | 'origin_rejected'
  | 'heartbeat_timeout'
  | 'connection_lost'

export interface WsReadyFrame {
  type: 'ready'
  latest: number
}

export interface WsHeartbeatFrame {
  type: 'heartbeat'
}

export interface Page<T> {
  items: T[]
  total: number
}

export type WebAuthnOptionsJson = PasskeyOptions

export interface AppNotification {
  id: string
  title: string
  body: string
  severity: 'info' | 'warn' | 'error'
  createdAt: string
  read: boolean
}
