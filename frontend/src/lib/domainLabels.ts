import {
  classifyBrowserError,
  classifyBrowserErrorMessage,
  isRawBrowserSyntaxMessage,
} from '@/lib/errorFormatting'
import type {
  AccountStatus,
  AutoScheduleOutcome,
  ConnectionState,
  DeploymentState,
  ErrorCode,
  EventType,
  HealthProvider,
  HealthStatus,
  Kind,
  MetricsSource,
  PluginSchema,
  PreflightProvider,
  RateSource,
  SessionAccess,
  SessionOwnership,
  SessionState,
  SessionWatchdog,
  StageName,
  StageStatus,
  TaskState,
  WsCloseReason,
} from '@/types/api'

export type BadgeTone = 'active' | 'info' | 'warn' | 'danger' | 'neutral'

export const RATE_SOURCE_LABEL: Record<RateSource, string> = {
  estimated: '估算费率',
  measured: '实测费率',
  provider_reported: '平台回报',
  unavailable: '费率未知',
}

export const KIND_LABELS: Record<Kind, string> = {
  clean: '纯净 GPU',
  comfyui: 'ComfyUI',
  minimax_h3: 'MiniMax H3 Video Studio',
  llama_cpp: 'llama.cpp',
  jupyter: 'Jupyter Notebook',
  plugin: '自定义插件',
}

export const TASK_STATE_BADGE: Record<
  TaskState,
  { label: string; tone: 'active' | 'warn' | 'danger' | 'neutral' }
> = {
  queued: { label: '排队中', tone: 'active' },
  requesting: { label: '正在申请', tone: 'active' },
  waiting: { label: '退避等待中', tone: 'active' },
  paused: { label: '已暂停', tone: 'warn' },
  reconciling: { label: '状态对账中', tone: 'warn' },
  succeeded: { label: '已分配', tone: 'active' },
  failed: { label: '申请失败', tone: 'danger' },
  timed_out: { label: '等待超时', tone: 'warn' },
  cancelled: { label: '已取消', tone: 'neutral' },
}

export const DEPLOY_STATUS_BADGE: Record<
  DeploymentState,
  { label: string; tone: BadgeTone }
> = {
  pending: { label: '等待执行', tone: 'info' },
  running: { label: '部署中', tone: 'active' },
  succeeded: { label: '部署完成', tone: 'active' },
  failed: { label: '部署失败', tone: 'danger' },
  cancelled: { label: '已取消', tone: 'warn' },
}

export const STAGE_LABELS: Record<StageName, string> = {
  acquire_runtime: '获取运行时',
  check_hardware: '检查硬件',
  install_dependencies: '安装依赖',
  download_model: '下载模型',
  start_service: '启动服务',
  health_check: '健康检查',
  complete: '部署完成',
}

export const STAGE_STATUS_TEXT: Record<StageStatus, string> = {
  pending: '等待中',
  running: '执行中',
  succeeded: '已完成',
  failed: '失败',
  skipped: '已跳过',
  cancelled: '已取消',
}

export const SESSION_STATE_BADGE: Record<
  SessionState,
  { label: string; tone: 'active' | 'warn' | 'danger' | 'neutral' }
> = {
  verifying: { label: '校验中', tone: 'warn' },
  unclaimed: { label: '待接管', tone: 'warn' },
  active: { label: '运行中', tone: 'active' },
  releasing: { label: '释放中', tone: 'warn' },
  released: { label: '已释放', tone: 'neutral' },
  disconnected: { label: '已断开', tone: 'danger' },
  unknown: { label: '状态未知', tone: 'neutral' },
}

export const SESSION_OWNERSHIP_LABEL: Record<SessionOwnership, string> = {
  pilot: '托管实例',
  external: '外部实例',
  unknown: '归属未知',
}

export const SESSION_OWNERSHIP_BADGE: Record<
  SessionOwnership,
  { label: string; tone: 'active' | 'neutral' }
> = {
  pilot: { label: SESSION_OWNERSHIP_LABEL.pilot, tone: 'active' },
  external: { label: SESSION_OWNERSHIP_LABEL.external, tone: 'neutral' },
  unknown: { label: SESSION_OWNERSHIP_LABEL.unknown, tone: 'neutral' },
}

export const SESSION_WATCHDOG_LABEL: Record<SessionWatchdog, string> = {
  unavailable: '未启用',
  armed: '运行中',
  failed: '异常',
}

export const SESSION_ACCESS_LABEL: Record<SessionAccess, string> = {
  private_tunnel: '私密隧道',
  unavailable: '不可用',
}

export const ACCOUNT_STATUS_BADGE: Record<
  AccountStatus,
  { label: string; tone: 'active' | 'warn' | 'danger' }
> = {
  connected: { label: '授权有效', tone: 'active' },
  expired: { label: '授权已失效', tone: 'danger' },
  unavailable: { label: '状态不可用', tone: 'warn' },
}

export const METRICS_SOURCE_BADGE: Record<
  MetricsSource,
  { label: string; tone: 'active' | 'warn' | 'neutral' }
> = {
  operator_ssh: { label: '手动 SSH 映射（仅展示）', tone: 'warn' },
  mock: { label: '模拟采样', tone: 'warn' },
  unavailable: { label: '监控来源不可用', tone: 'neutral' },
}

export function getMetricsSourceBadge(
  source: MetricsSource | undefined,
  provider?: HealthProvider,
): { label: string; tone: 'active' | 'warn' | 'neutral' } {
  if (source) {
    return METRICS_SOURCE_BADGE[source]
  }
  if (provider === 'mock') {
    return { label: '旧版模拟快照', tone: 'warn' }
  }
  return METRICS_SOURCE_BADGE.unavailable
}

export const HEALTH_PROVIDER_BADGE: Record<
  HealthProvider,
  { label: string; headerLabel: string; tone: 'active' | 'warn' | 'danger' }
> = {
  colab: { label: 'Colab 生产模式', headerLabel: '运行模式：Colab', tone: 'active' },
  mock: { label: '模拟模式', headerLabel: '运行模式：模拟', tone: 'warn' },
  disabled: { label: '已禁用', headerLabel: '运行模式：已禁用', tone: 'danger' },
}

export const WS_STATE_BADGE: Record<
  ConnectionState,
  { label: string; headerLabel: string; compactLabel: string; tone: 'active' | 'warn' | 'danger' }
> = {
  connected: {
    label: 'WebSocket 已连接',
    headerLabel: '后端已连接',
    compactLabel: '在线',
    tone: 'active',
  },
  reconnecting: {
    label: '正在重连',
    headerLabel: '重连中',
    compactLabel: '离线',
    tone: 'warn',
  },
  auth_failed: {
    label: '认证失败',
    headerLabel: '认证失败',
    compactLabel: '离线',
    tone: 'danger',
  },
  disconnected: {
    label: '已断开',
    headerLabel: '未连接',
    compactLabel: '离线',
    tone: 'danger',
  },
}

export interface WsConnectionDisplay {
  label: string
  headerLabel: string
  compactLabel: string
  tone: 'active' | 'warn' | 'danger'
  bannerTitle: string
  bannerDescription: string
  actionLabel: string
  actionKind: 'reconnect' | 'relogin'
}

export function getWsConnectionDisplay(
  wsState: ConnectionState,
  wsCloseReason: WsCloseReason | null = null,
): WsConnectionDisplay {
  if (wsState === 'connected') {
    return {
      ...WS_STATE_BADGE.connected,
      bannerTitle: '实时连接正常',
      bannerDescription: '当前展示的 GPU 与任务状态正通过实时通道同步。',
      actionLabel: '立即重连',
      actionKind: 'reconnect',
    }
  }
  if (wsCloseReason === 'origin_rejected') {
    return {
      label: '来源校验失败',
      headerLabel: '来源被拒',
      compactLabel: '受限',
      tone: 'danger',
      bannerTitle: '实时连接被拒绝（来源校验未通过，4403）',
      bannerDescription:
        '服务端拒绝了当前页面访问来源，实时状态已暂停更新。请核对访问域名与服务端允许来源配置，或刷新页面后重试。',
      actionLabel: '立即重试',
      actionKind: 'reconnect',
    }
  }
  if (wsCloseReason === 'auth_expired' || wsState === 'auth_failed') {
    return {
      ...WS_STATE_BADGE.auth_failed,
      bannerTitle: '实时连接认证已失效（4401）',
      bannerDescription:
        '当前管理会话已过期或已被撤销，页面展示的数据可能已过时。请重新登录以恢复实时同步。',
      actionLabel: '重新登录',
      actionKind: 'relogin',
    }
  }
  if (wsCloseReason === 'heartbeat_timeout') {
    return {
      ...WS_STATE_BADGE[wsState],
      bannerTitle: '实时连接心跳超时，正在重新连接',
      bannerDescription:
        '长时间未收到服务端心跳，当前展示的 GPU 与调度数据可能已过时。可点击立即重连或等待自动恢复。',
      actionLabel: '立即重连',
      actionKind: 'reconnect',
    }
  }
  if (wsState === 'reconnecting') {
    return {
      ...WS_STATE_BADGE.reconnecting,
      bannerTitle: '实时连接已中断，正在自动重连',
      bannerDescription:
        '当前展示的 GPU 实例与调度数据可能不是最新状态，网络恢复后将自动同步。',
      actionLabel: '立即重连',
      actionKind: 'reconnect',
    }
  }
  return {
    ...WS_STATE_BADGE.disconnected,
    bannerTitle: '实时连接已断开',
    bannerDescription: '当前展示的数据可能已过时，请点击立即重连恢复实时状态推送。',
    actionLabel: '立即重连',
    actionKind: 'reconnect',
  }
}

export const HEALTH_STATUS_LABEL: Record<HealthStatus, string> = {
  ok: '正常',
  degraded: '降级',
}

export const PREFLIGHT_PROVIDER_LABEL: Record<PreflightProvider, string> = {
  mock: '模拟模式',
  colab: 'Colab 模式',
}

export const AUTO_SCHEDULE_OUTCOME_BADGE: Record<
  AutoScheduleOutcome,
  { label: string; tone: 'active' | 'warn' | 'danger' | 'neutral' }
> = {
  triggered: { label: '已触发', tone: 'active' },
  skipped_busy: { label: '已有运行任务（已跳过）', tone: 'warn' },
  skipped_no_account: { label: '无可用账号（已跳过）', tone: 'warn' },
  skipped_readonly: { label: '后端只读（已跳过）', tone: 'danger' },
  skipped_blocked: { label: '预算或策略阻断（已跳过）', tone: 'danger' },
  skipped_error: { label: '触发失败（已跳过）', tone: 'danger' },
}

export const PLUGIN_SOURCE_LABEL: Record<PluginSchema['source'], string> = {
  pilot: '官方内置',
}

export function getPluginSourceLabel(source: PluginSchema['source'] | string): string {
  if (source in PLUGIN_SOURCE_LABEL) {
    return PLUGIN_SOURCE_LABEL[source as PluginSchema['source']]
  }
  return '外部插件'
}

export const HISTORY_FILTER_STATUSES: readonly TaskState[] = [
  'succeeded',
  'timed_out',
  'failed',
  'cancelled',
] as const

export function getHistoryStatusBadge(
  status: TaskState | SessionState | string,
): { label: string; tone: 'active' | 'warn' | 'danger' | 'neutral' } {
  if (status in TASK_STATE_BADGE) {
    return TASK_STATE_BADGE[status as TaskState]
  }
  if (status in SESSION_STATE_BADGE) {
    return SESSION_STATE_BADGE[status as SessionState]
  }
  return { label: status, tone: 'neutral' }
}

const RAW_SNAKE_CASE_CODE_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/

export const DEFAULT_ERROR_LABEL = '请求处理失败，请稍后重试'

export const ERROR_CODE_LABELS: Record<ErrorCode, string> = {
  unauthorized: '登录状态已失效，请重新登录',
  forbidden: '当前无权执行此操作',
  invalid_request: '请求参数无效，请检查表单配置后重试',
  not_found: '未找到目标资源，请刷新后重试',
  conflict: '当前存在状态冲突，请刷新状态后重试',
  idempotency_conflict: '重复请求发生冲突，请刷新页面后重试',
  capacity_exhausted: '当前 GPU 资源不足',
  quota_exceeded: '账号配额已用尽',
  permission_denied: '账号权限不足',
  network_error: '网络连接异常，请检查网络或稍后重试',
  auth_expired: 'Google 授权已失效，请重新登录',
  rate_limited: '请求过于频繁，请稍后再试',
  low_balance: 'CU 余额不足，已触发保护',
  rate_unknown: '未获取单卡费率，已拦截最大费率限制',
  rate_exceeded: '超出单次消费或费率上限',
  hardware_mismatch: '分配到的显卡不满足显存要求',
  ownership_unknown: '非本平台托管的实例，禁止释放或修改',
  allocation_uncertain: '申请结果待核对，请稍后刷新确认',
  plugin_untrusted: '该插件未受信任，服务端策略已禁止此操作',
  deployment_failed: '部署执行失败，请查看部署日志排查原因',
  unsupported: '当前运行模式或配置暂不支持此操作',
  timeout: '操作等待超时，请稍后重试',
  provider_unavailable: '远端计算服务暂不可用，请稍后重试',
  internal_error: '服务端发生内部错误，请稍后重试',
}

export const WS_EVENT_LABELS: Record<EventType, string> = {
  'task.started': '调度已开始',
  'task.updated': '调度状态已更新',
  'task.succeeded': '调度申请成功',
  'task.timed_out': '调度等待超时',
  'task.failed': '调度申请失败',
  'deployment.started': '部署已开始',
  'deployment.updated': '部署进度已更新',
  'deployment.cancelled': '部署已取消',
  'deployment.succeeded': '部署已完成',
  'deployment.failed': '部署执行失败',
  'account.low_balance': '余额低于保护阈值',
  'account.auth_expired': '授权已失效',
  'session.updated': '实例状态已更新',
  'session.stopping': '实例正在停止',
  'session.disconnected': '实例连接断开',
  'session.released': '实例已释放',
  'log.created': '新增运行日志',
  'settings.updated': '系统设置已更新',
  'auto_schedule.updated': '每日定时调度已更新',
  'template.updated': '部署模板已更新',
  resync_required: '需要重新同步状态',
}

function appendRetryAfter(label: string, retryAfterSeconds?: number | null): string {
  if (
    typeof retryAfterSeconds === 'number' &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds > 0
  ) {
    return `${label}（约 ${Math.ceil(retryAfterSeconds)} 秒后可重试）`
  }
  return label
}

export function isKnownErrorCode(value: string): value is ErrorCode {
  return value in ERROR_CODE_LABELS
}

export function formatErrorCode(
  code: ErrorCode | string | null | undefined,
  options?: { retryAfterSeconds?: number | null; fallback?: string },
): string {
  const fallback = options?.fallback ?? DEFAULT_ERROR_LABEL
  const trimmed = code?.trim() ?? ''
  if (!trimmed) return appendRetryAfter(fallback, options?.retryAfterSeconds)
  const browserCode = classifyBrowserErrorMessage(trimmed)
  let label: string
  if (isKnownErrorCode(trimmed)) label = ERROR_CODE_LABELS[trimmed]
  else if (browserCode) label = ERROR_CODE_LABELS[browserCode]
  else if (RAW_SNAKE_CASE_CODE_RE.test(trimmed) || isRawBrowserSyntaxMessage(trimmed)) label = fallback
  else label = trimmed
  return appendRetryAfter(label, options?.retryAfterSeconds)
}

function getApiErrorMeta(error: unknown): { code: string | null; retryAfterSeconds: number | null } {
  if (error instanceof Error && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
    const rawRetry = 'retryAfterSeconds' in error ? (error as { retryAfterSeconds?: unknown }).retryAfterSeconds : null
    return { code: (error as { code: string }).code, retryAfterSeconds: typeof rawRetry === 'number' ? rawRetry : null }
  }
  return { code: null, retryAfterSeconds: null }
}

export function isConflictError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const status = 'status' in error ? (error as { status?: unknown }).status : null
  const code = 'code' in error ? (error as { code?: unknown }).code : null
  return status === 409 || code === 'conflict'
}

export function formatApiError(
  error: unknown,
  fallback: string,
  overrides?: Partial<Record<ErrorCode, string>>,
): string {
  const { code, retryAfterSeconds } = getApiErrorMeta(error)
  if (code) {
    if (isKnownErrorCode(code) && overrides?.[code]) {
      return appendRetryAfter(overrides[code], retryAfterSeconds)
    }
    return formatErrorCode(code, { retryAfterSeconds, fallback })
  }
  const browserCode = classifyBrowserError(error)
  if (browserCode) {
    const override = overrides?.[browserCode]
    return override
      ? appendRetryAfter(override, retryAfterSeconds)
      : formatErrorCode(browserCode, { retryAfterSeconds, fallback })
  }
  if (error instanceof SyntaxError) return fallback
  const trimmed = error instanceof Error ? error.message.trim() : ''
  return trimmed ? formatErrorCode(trimmed, { retryAfterSeconds, fallback }) : fallback
}
