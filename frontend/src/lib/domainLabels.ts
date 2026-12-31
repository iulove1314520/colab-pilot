import type {
  AccountStatus,
  AutoScheduleOutcome,
  ConnectionState,
  DeploymentState,
  ErrorCode,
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

export const HISTORY_FILTER_STATUSES = [
  'succeeded',
  'timed_out',
  'failed',
  'cancelled',
  'released',
] as const

export type HistoryFilterStatus = (typeof HISTORY_FILTER_STATUSES)[number]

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

export const API_ERROR_CODE_LABELS: Partial<Record<ErrorCode, string>> = {
  conflict: '当前实例状态冲突（可能尚未接管或接管窗口已过期），请刷新状态或重新申请实例',
  ownership_unknown: '当前实例归属未知，仅支持操作托管实例',
  unsupported: '当前运行模式或配置暂不支持此操作',
  not_found: '目标实例或部署模板不存在，请刷新后重试',
  invalid_request: '请求参数无效，请检查表单配置后重试',
  unauthorized: '登录状态已失效，请重新登录',
  forbidden: '当前无权执行此操作',
  plugin_untrusted: '该插件未受信任，当前仅支持保存草稿',
  deployment_failed: '部署执行失败，请查看部署日志排查原因',
  rate_limited: '请求过于频繁，请稍后再试',
  timeout: '操作超时，请稍后重试',
  provider_unavailable: '后端计算服务当前不可用，请稍后重试',
  network_error: '网络连接异常，请检查网络后重试',
  internal_error: '服务端发生内部错误，请稍后重试',
}

function getApiErrorCode(error: unknown): ErrorCode | null {
  if (
    error instanceof Error &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    return (error as { code: ErrorCode }).code
  }
  return null
}

export function formatApiError(
  error: unknown,
  fallback: string,
  overrides?: Partial<Record<ErrorCode, string>>,
): string {
  const code = getApiErrorCode(error)
  if (code) {
    const localized = overrides?.[code] ?? API_ERROR_CODE_LABELS[code]
    if (localized) {
      return localized
    }
  }
  if (error instanceof Error && error.message && error.message !== code) {
    return error.message
  }
  return fallback
}
