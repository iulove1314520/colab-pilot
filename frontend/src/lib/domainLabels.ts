import type {
  DeploymentState,
  Kind,
  RateSource,
  StageName,
  StageStatus,
  TaskState,
} from '@/types/api'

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
  { label: string; tone: 'active' | 'info' | 'warn' | 'danger' | 'neutral' }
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
