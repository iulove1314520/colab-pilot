import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Kind, Policy, ScalarParamValue } from '@/types/api'

const SENSITIVE_KEY_PATTERN = /(token|secret|password|passwd|api[_-]?key|oauth|credential|cookie|code)/i

/**
 * Strips any key that could hold credentials before saving non-sensitive drafts to localStorage.
 */
export function sanitizeNonSensitiveParams(
  params: Record<string, ScalarParamValue>,
): Record<string, ScalarParamValue> {
  const clean: Record<string, ScalarParamValue> = {}
  for (const [key, value] of Object.entries(params)) {
    if (!SENSITIVE_KEY_PATTERN.test(key)) {
      clean[key] = value
    }
  }
  return clean
}

export type PolicySource = 'system' | 'custom'

export interface SchedulerFormDraft {
  mode: 'single' | 'priority'
  accountId: string
  templateId: string | null
  policy: Policy
}

export const DEFAULT_POLICY: Policy = {
  priority: [
    { gpu: 'L4', min_vram_mib: 0 },
    { gpu: 'A100', min_vram_mib: 80000 },
    { gpu: 'H100', min_vram_mib: 0 },
  ],
  min_vram_mib: 0,
  max_cu_per_hour: null,
  max_wait_seconds: 7200,
  retry: {
    initial_seconds: 60,
    cap_seconds: 180,
    multiplier: 2.0,
    jitter_fraction: 0.2,
  },
}

export const DEFAULT_SCHEDULER_DRAFT: SchedulerFormDraft = {
  mode: 'priority',
  accountId: '',
  templateId: null,
  policy: DEFAULT_POLICY,
}

export function clonePolicyDraft(policy: Policy): Policy {
  return {
    ...policy,
    priority: policy.priority.map((c) => ({ ...c })),
    retry: { ...policy.retry },
  }
}

export function modeFromPolicy(policy: Policy): 'single' | 'priority' {
  return policy.priority.length === 1 ? 'single' : 'priority'
}

function isSameRetry(a: Policy['retry'], b: Policy['retry']): boolean {
  return (
    a.initial_seconds === b.initial_seconds &&
    a.cap_seconds === b.cap_seconds &&
    a.multiplier === b.multiplier &&
    a.jitter_fraction === b.jitter_fraction
  )
}

export function isSamePolicy(a: Policy, b: Policy): boolean {
  if (
    a.min_vram_mib !== b.min_vram_mib ||
    a.max_cu_per_hour !== b.max_cu_per_hour ||
    a.max_wait_seconds !== b.max_wait_seconds ||
    a.priority.length !== b.priority.length ||
    !isSameRetry(a.retry, b.retry)
  ) {
    return false
  }
  return a.priority.every(
    (item, idx) =>
      item.gpu === b.priority[idx].gpu && item.min_vram_mib === b.priority[idx].min_vram_mib,
  )
}

function inferMigratedPolicySource(persisted: Partial<DraftState>): PolicySource {
  if (persisted.policySource === 'system' || persisted.policySource === 'custom') {
    return persisted.policySource
  }
  const legacyDraft = persisted.schedulerDraft
  if (!legacyDraft || !legacyDraft.policy || !legacyDraft.policy.retry) {
    return 'system'
  }
  const matchesLegacyDefault =
    (legacyDraft.mode ?? 'priority') === DEFAULT_SCHEDULER_DRAFT.mode &&
    isSamePolicy(legacyDraft.policy, DEFAULT_POLICY)
  return matchesLegacyDefault ? 'system' : 'custom'
}

interface DraftState {
  schedulerDraft: SchedulerFormDraft
  policySource: PolicySource
  lastSubmittedScheduler: SchedulerFormDraft | null
  deploySelectedSessionId: string
  deploySelectedTemplateId: string
  deploySelectedKind: Kind | ''
  updateSchedulerDraft: (patch: Partial<SchedulerFormDraft>) => void
  updateSchedulerPolicy: (patch: Partial<Policy>) => void
  setSchedulerDraft: (draft: SchedulerFormDraft, source?: PolicySource) => void
  resetSchedulerPolicyToSystem: (systemPolicy: Policy | null) => void
  recordLastSubmittedScheduler: (draft: SchedulerFormDraft) => void
  setDeploySelection: (patch: { sessionId?: string; templateId?: string; kind?: Kind | '' }) => void
  clearDeletedTemplate: (templateId: string) => void
}

export const useDraftStore = create<DraftState>()(
  persist(
    (set) => ({
      schedulerDraft: DEFAULT_SCHEDULER_DRAFT,
      policySource: 'system',
      lastSubmittedScheduler: null,
      deploySelectedSessionId: '',
      deploySelectedTemplateId: '',
      deploySelectedKind: '',
      updateSchedulerDraft: (patch) =>
        set((state) => {
          const mutatesPolicy = patch.mode !== undefined || patch.policy !== undefined
          return {
            schedulerDraft: { ...state.schedulerDraft, ...patch },
            policySource: mutatesPolicy ? 'custom' : state.policySource,
          }
        }),
      updateSchedulerPolicy: (patch) =>
        set((state) => ({
          schedulerDraft: {
            ...state.schedulerDraft,
            policy: { ...state.schedulerDraft.policy, ...patch },
          },
          policySource: 'custom',
        })),
      setSchedulerDraft: (draft, source = 'custom') =>
        set({
          schedulerDraft: draft,
          policySource: source,
        }),
      resetSchedulerPolicyToSystem: (systemPolicy) =>
        set((state) => {
          const nextPolicy = clonePolicyDraft(systemPolicy ?? DEFAULT_POLICY)
          return {
            schedulerDraft: {
              ...state.schedulerDraft,
              mode: modeFromPolicy(nextPolicy),
              policy: nextPolicy,
            },
            policySource: 'system',
          }
        }),
      recordLastSubmittedScheduler: (draft) =>
        set({
          lastSubmittedScheduler: draft,
          schedulerDraft: draft,
        }),
      setDeploySelection: (patch) =>
        set((state) => ({
          deploySelectedSessionId:
            patch.sessionId !== undefined ? patch.sessionId : state.deploySelectedSessionId,
          deploySelectedTemplateId:
            patch.templateId !== undefined ? patch.templateId : state.deploySelectedTemplateId,
          deploySelectedKind:
            patch.kind !== undefined ? patch.kind : state.deploySelectedKind,
        })),
      clearDeletedTemplate: (templateId) =>
        set((state) => {
          const matchesScheduler = state.schedulerDraft.templateId === templateId
          const matchesLastSubmitted = state.lastSubmittedScheduler?.templateId === templateId
          const matchesDeploy = state.deploySelectedTemplateId === templateId
          if (!matchesScheduler && !matchesLastSubmitted && !matchesDeploy) {
            return state
          }
          return {
            schedulerDraft: matchesScheduler
              ? { ...state.schedulerDraft, templateId: null }
              : state.schedulerDraft,
            lastSubmittedScheduler:
              matchesLastSubmitted && state.lastSubmittedScheduler
                ? { ...state.lastSubmittedScheduler, templateId: null }
                : state.lastSubmittedScheduler,
            deploySelectedTemplateId: matchesDeploy ? '' : state.deploySelectedTemplateId,
          }
        }),
    }),
    {
      name: 'colab-pilot-non-sensitive-drafts-v3',
      partialize: (state) => ({
        schedulerDraft: state.schedulerDraft,
        policySource: state.policySource,
        lastSubmittedScheduler: state.lastSubmittedScheduler,
        deploySelectedSessionId: state.deploySelectedSessionId,
        deploySelectedTemplateId: state.deploySelectedTemplateId,
        deploySelectedKind: state.deploySelectedKind,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<DraftState>
        return {
          ...currentState,
          ...persisted,
          policySource: inferMigratedPolicySource(persisted),
        }
      },
    },
  ),
)
