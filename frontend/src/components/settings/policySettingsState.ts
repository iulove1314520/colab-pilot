import type { Dashboard, Health, Policy, Settings } from '@/types/api'

export type SettingsLockMode = 'none' | 'full_task' | 'raise_session_cu_only' | 'full_session'

function isDefaultPolicyValid(policy: Policy): boolean {
  return policy.priority.length >= 1 && policy.priority.length <= 5
}

function arePoliciesEqual(a: Policy, b: Policy): boolean {
  if (
    a.min_vram_mib !== b.min_vram_mib ||
    a.max_cu_per_hour !== b.max_cu_per_hour ||
    a.max_wait_seconds !== b.max_wait_seconds ||
    a.retry.initial_seconds !== b.retry.initial_seconds ||
    a.retry.cap_seconds !== b.retry.cap_seconds ||
    a.retry.multiplier !== b.retry.multiplier ||
    a.retry.jitter_fraction !== b.retry.jitter_fraction ||
    a.priority.length !== b.priority.length
  ) {
    return false
  }
  return a.priority.every(
    (cand, idx) =>
      cand.gpu === b.priority[idx]?.gpu && cand.min_vram_mib === b.priority[idx]?.min_vram_mib,
  )
}

export function resolveSettingsLockMode(
  activeTask: Dashboard['task'] | undefined,
  activeSession: Dashboard['session'] | undefined,
): SettingsLockMode {
  if (activeTask) return 'full_task'
  if (!activeSession) return 'none'
  return activeSession.status === 'active' ? 'raise_session_cu_only' : 'full_session'
}

export function getSettingsHeaderDescription(health: Health | undefined): string {
  if (health?.provider === 'colab') {
    if (health.colab_allow_allocate) {
      return 'Colab 实时分配已启用：保存的调度与成本保护策略将应用于真实 GPU 分配与计费'
    }
    return 'Colab 只读模式：保存设置仅更新本地调度策略与低余额告警阈值，不会触发真实 GPU 分配'
  }
  return '设置将同步至后端并应用于后续调度任务与成本保护策略'
}

export function getLockBannerMessage(lockMode: SettingsLockMode): string | null {
  if (lockMode === 'full_task') {
    return '当前存在进行中的调度任务：全部调度与成本保护配置已锁定，请等待任务结束后再修改。'
  }
  if (lockMode === 'raise_session_cu_only') {
    return '当前存在运行中的 GPU 会话：仅允许调高「单次消费上限（CU）」，其余配置需等待会话结束后修改。'
  }
  if (lockMode === 'full_session') {
    return '当前存在未结束的 GPU 会话：全部配置已锁定，需等待会话进入运行中或完全释放后再修改。'
  }
  return null
}

export function isSettingsDraftDirty(data: Settings, form: Settings): boolean {
  const hasPolicyChanges = !arePoliciesEqual(form.policy, data.policy)
  return (
    form.run_minutes !== data.run_minutes ||
    form.max_session_cu !== data.max_session_cu ||
    form.reserve_cu !== data.reserve_cu ||
    form.claim_minutes !== data.claim_minutes ||
    form.release_on_deploy_failure !== data.release_on_deploy_failure ||
    hasPolicyChanges
  )
}

export function computeSettingsFormState(
  data: Settings,
  form: Settings,
  lockMode: SettingsLockMode,
) {
  const otherFieldsLocked = lockMode !== 'none'
  const sessionCuLocked = lockMode === 'full_task' || lockMode === 'full_session'
  const hasPolicyChanges = !arePoliciesEqual(form.policy, data.policy)
  const hasOtherFieldChanges =
    form.run_minutes !== data.run_minutes ||
    form.reserve_cu !== data.reserve_cu ||
    form.claim_minutes !== data.claim_minutes ||
    form.release_on_deploy_failure !== data.release_on_deploy_failure ||
    hasPolicyChanges
  const hasSessionCuChange = form.max_session_cu !== data.max_session_cu
  const isDirty = hasOtherFieldChanges || hasSessionCuChange
  const isPolicyValid = isDefaultPolicyValid(form.policy)
  const isValidActiveSessionRaise =
    lockMode === 'raise_session_cu_only' &&
    !hasOtherFieldChanges &&
    form.max_session_cu > data.max_session_cu
  const canSaveUnderLock = lockMode === 'none' || isValidActiveSessionRaise
  const showRaiseOnlyHint =
    lockMode === 'raise_session_cu_only' &&
    hasSessionCuChange &&
    form.max_session_cu <= data.max_session_cu

  return {
    otherFieldsLocked,
    sessionCuLocked,
    isDirty,
    isPolicyValid,
    canSaveUnderLock,
    showRaiseOnlyHint,
  }
}
