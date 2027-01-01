import { vi } from 'vitest'
import type {
  Account,
  Ack,
  AttemptRecord,
  AuthSessionStatus,
  AutoSchedule,
  AutoScheduleInput,
  Bucket,
  Dashboard,
  DeployRequest,
  Deployment,
  DeploymentPlan,
  Gpu,
  Hardware,
  Health,
  HealthProvider,
  HistoryItem,
  Log,
  Metrics,
  Page,
  PasskeySummary,
  PluginSchema,
  Policy,
  Preflight,
  ScheduleRequest,
  Session,
  Settings,
  Task,
  Telegram,
  Template,
  TemplateInput,
  ToggleRequest,
} from '@/types/api'

export interface ApiFetchMockOptions {
  provider?: HealthProvider
  colabAllowAllocate?: boolean
  dashboardTask?: Task | null
  dashboardSession?: Session | null
  extraTemplates?: Template[]
}

export interface ApiFetchMockHandle {
  fetchMock: ReturnType<typeof vi.fn>
  requests: Array<{
    url: string
    path: string
    searchParams: URLSearchParams
    method: string
    headers: Headers
    body: unknown
  }>
  restore: () => void
}

const DEFAULT_POLICY: Policy = {
  priority: [
    { gpu: 'G4', min_vram_mib: 0 },
    { gpu: 'H100', min_vram_mib: 0 },
    { gpu: 'A100', min_vram_mib: 80000 },
  ],
  min_vram_mib: 0,
  max_cu_per_hour: null,
  max_wait_seconds: 7200,
  retry: {
    initial_seconds: 60,
    cap_seconds: 180,
    multiplier: 2,
    jitter_fraction: 0.2,
  },
}

function handleMockAdjustWait(
  method: string,
  path: string,
  body: unknown,
  tasks: Task[],
): { response: Response; nextTasks: Task[] } | null {
  const match = method === 'POST' ? path.match(/^\/scheduler\/tasks\/([^/]+)\/adjust-wait$/) : null
  if (!match) return null
  const target = tasks.find((t) => t.id === match[1])
  if (!target) {
    return {
      response: jsonResponse({ code: 'not_found', message: 'not_found', request_id: 'req_mock' }, 404),
      nextTasks: tasks,
    }
  }
  const payload = body as { value?: string } | undefined
  const raw = (payload?.value ?? '').trim().toLowerCase()
  const dur = /^([1-9]\d*)(h|m)$/.exec(raw)
  const deltaMs = dur
    ? Number(dur[1]) * (dur[2] === 'h' ? 3600_000 : 60_000)
    : 3600_000
  const nextDeadline = new Date(new Date(target.deadline).getTime() + deltaMs)
  const updated: Task = {
    ...target,
    deadline: nextDeadline.toISOString(),
    policy: {
      ...target.policy,
      max_wait_seconds: Math.max(
        1,
        Math.ceil((nextDeadline.getTime() - new Date(target.created_at).getTime()) / 1000),
      ),
    },
  }
  return {
    response: jsonResponse(updated),
    nextTasks: tasks.map((t) => (t.id === target.id ? updated : t)),
  }
}

function buildWeekdayHourBuckets(): Bucket[] {
  const items: Bucket[] = []
  for (let iso = 1; iso <= 7; iso++) {
    for (let h = 0; h < 24; h++) {
      const hour = String(h).padStart(2, '0')
      const key = `${iso}-${hour}`
      if (iso === 1 && h === 3) {
        items.push({
          key,
          requests: 0,
          successes: 0,
          success_ratio: null,
          average_wait_seconds: null,
          runtime_seconds: null,
          estimated_cu: null,
          measured_cu: null,
        })
      } else if (iso === 6 && h === 5) {
        items.push({
          key,
          requests: 3,
          successes: 2,
          success_ratio: 2 / 3,
          average_wait_seconds: 42,
          runtime_seconds: 3600,
          estimated_cu: 1.5,
          measured_cu: 1.4,
        })
      } else if (iso === 2 && h === 2) {
        items.push({
          key,
          requests: 6,
          successes: 0,
          success_ratio: 0,
          average_wait_seconds: 120,
          runtime_seconds: 0,
          estimated_cu: 0,
          measured_cu: 0,
        })
      } else {
        const requests = 10
        const successes = (iso + h) % 4 === 0 ? 10 : (iso + h) % 4 === 1 ? 8 : (iso + h) % 4 === 2 ? 5 : 2
        items.push({
          key,
          requests,
          successes,
          success_ratio: successes / requests,
          average_wait_seconds: 35,
          runtime_seconds: 3600,
          estimated_cu: 2.0,
          measured_cu: 1.9,
        })
      }
    }
  }
  return items
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'X-Request-ID': 'req_test_01',
    },
  })
}

/**
 * Installs a lightweight, OpenAPI-contract-typed fetch stub for Vitest.
 * Keeps production bundles completely free of test fixtures.
 */
export function installApiFetchMock(options: ApiFetchMockOptions = {}): ApiFetchMockHandle {
  const now = Date.now()
  const isoNow = new Date(now).toISOString()
  const staleSampleIso = new Date(now - 8 * 60 * 1000).toISOString()

  const health: Health = {
    status: 'ok',
    version: '0.9.0',
    provider: options.provider ?? 'mock',
    colab_allow_allocate:
      (options.provider ?? 'mock') === 'colab' ? Boolean(options.colabAllowAllocate) : false,
  }

  const account: Account = {
    id: 'acc_primary',
    email: 'operator@example.com',
    status: 'connected',
    balance_cu: 245.5,
    rate: { source: 'estimated', cu_per_hour: 1.17, observed_at: isoNow },
    assignment_count: 1,
    sampled_at: isoNow,
  }

  const gpus: Hardware[] = [
    { gpu: 'T4', selectable: true, vram_options_mib: [15360], rate: { source: 'estimated', cu_per_hour: 1.17, observed_at: isoNow } },
    { gpu: 'L4', selectable: true, vram_options_mib: [23034], rate: { source: 'estimated', cu_per_hour: 4.82, observed_at: isoNow } },
    { gpu: 'G4', selectable: true, vram_options_mib: [97887], rate: { source: 'estimated', cu_per_hour: 6.5, observed_at: isoNow } },
    { gpu: 'A100', selectable: true, vram_options_mib: [40960, 81920], rate: { source: 'estimated', cu_per_hour: 11.77, observed_at: isoNow } },
    { gpu: 'H100', selectable: true, vram_options_mib: [81559], rate: { source: 'estimated', cu_per_hour: 19.6, observed_at: isoNow } },
  ]

  const pilotMetrics: Metrics = {
    source: 'mock',
    sampled_at: isoNow,
    gpu_name: 'NVIDIA L4',
    vram_total_mib: 23034,
    vram_used_mib: 8192,
    gpu_percent: 48,
    cpu_percent: 24,
    memory_percent: 38,
    disk_percent: 31,
  }

  const externalMetrics: Metrics = {
    source: 'operator_ssh',
    sampled_at: staleSampleIso,
    gpu_name: 'NVIDIA T4',
    vram_total_mib: 15360,
    vram_used_mib: 4096,
    gpu_percent: 15,
    cpu_percent: 12,
    memory_percent: 29,
    disk_percent: 22,
  }

  const pilotSession: Session = {
    id: 'sess_pilot_01',
    account_id: account.id,
    task_id: 'task_hist_01',
    ownership: 'pilot',
    status: 'active',
    gpu: 'L4',
    region: 'us-central1',
    metrics: pilotMetrics,
    rate: { source: 'estimated', cu_per_hour: 4.82, observed_at: isoNow },
    estimated_cu: 2.4,
    started_at: new Date(now - 30 * 60 * 1000).toISOString(),
    uptime_seconds: 1800,
    claim_by: null,
    stop_at: new Date(now + 90 * 60 * 1000).toISOString(),
    ended_at: null,
    watchdog: 'armed',
    access: 'private_tunnel',
  }

  const externalSession: Session = {
    id: 'sess_ext_02',
    account_id: account.id,
    task_id: null,
    ownership: 'external',
    status: 'active',
    gpu: 'T4',
    region: 'us-east1',
    metrics: externalMetrics,
    rate: { source: 'unavailable', cu_per_hour: null, observed_at: null },
    estimated_cu: null,
    started_at: new Date(now - 45 * 60 * 1000).toISOString(),
    uptime_seconds: 2700,
    claim_by: null,
    stop_at: null,
    ended_at: null,
    watchdog: 'unavailable',
    access: 'unavailable',
  }

  const sessions: Session[] = [pilotSession, externalSession]

  const templates: Template[] = [
    {
      id: 'tpl_clean',
      name: 'Clean Runtime',
      kind: 'clean',
      parameters: {},
      plugin: null,
      is_default: false,
      updated_at: isoNow,
    },
    {
      id: 'tpl_comfyui',
      name: 'ComfyUI Flux Studio',
      kind: 'comfyui',
      parameters: { port: 8188 },
      plugin: null,
      is_default: true,
      updated_at: isoNow,
    },
    {
      id: 'tpl_minimax_h3',
      name: 'MiniMax H3 Video Studio',
      kind: 'minimax_h3',
      parameters: {},
      plugin: {
        source: 'https://github.com/example/minimax-h3-plugin',
        revision: 'main',
        permissions: ['network'],
        needs: ['gpu'],
        trusted: false,
      },
      is_default: false,
      updated_at: isoNow,
    },
    ...(options.extraTemplates ?? []),
  ]

  const templatePlans: Record<string, DeploymentPlan> = {
    tpl_clean: {
      kind: 'clean',
      simulation_only: true,
      deployable: true,
      required_files: [],
      services: [],
      skipped_stages: ['install_dependencies', 'download_model', 'start_service', 'health_check'],
      blockers: [],
    },
    tpl_comfyui: {
      kind: 'comfyui',
      simulation_only: true,
      deployable: true,
      required_files: ['models/checkpoints/flux1-dev.safetensors'],
      services: ['127.0.0.1:8188'],
      skipped_stages: [],
      blockers: [],
    },
    tpl_minimax_h3: {
      kind: 'minimax_h3',
      simulation_only: true,
      deployable: false,
      required_files: [],
      services: [],
      skipped_stages: [],
      blockers: ['plugin_untrusted'],
    },
  }

  const pluginSchemas: PluginSchema[] = [
    {
      kind: 'clean',
      source: 'pilot',
      can_save: true,
      deployable: true,
      needs: [],
      parameters_schema: { type: 'object', properties: {} },
    },
    {
      kind: 'comfyui',
      source: 'pilot',
      can_save: true,
      deployable: true,
      needs: ['gpu'],
      parameters_schema: {
        type: 'object',
        properties: { port: { type: 'integer', default: 8188, minimum: 1024, maximum: 65535 } },
      },
    },
    {
      kind: 'minimax_h3',
      source: 'pilot',
      can_save: true,
      deployable: false,
      needs: ['gpu'],
      parameters_schema: { type: 'object', properties: {} },
    },
  ]

  const initialDeployment: Deployment = {
    id: 'dep_initial_01',
    session_id: pilotSession.id,
    template_id: 'tpl_clean',
    configuration: {
      name: 'Clean Runtime',
      kind: 'clean',
      parameters: {},
      plugin: null,
    },
    status: 'succeeded',
    created_at: new Date(now - 20 * 60 * 1000).toISOString(),
    finished_at: new Date(now - 19 * 60 * 1000).toISOString(),
    error: null,
    stages: [
      { name: 'acquire_runtime', status: 'succeeded', started_at: isoNow, finished_at: isoNow, error: null },
      { name: 'check_hardware', status: 'succeeded', started_at: isoNow, finished_at: isoNow, error: null },
      { name: 'install_dependencies', status: 'skipped', started_at: null, finished_at: null, error: null },
      { name: 'download_model', status: 'skipped', started_at: null, finished_at: null, error: null },
      { name: 'start_service', status: 'skipped', started_at: null, finished_at: null, error: null },
      { name: 'health_check', status: 'skipped', started_at: null, finished_at: null, error: null },
      { name: 'complete', status: 'succeeded', started_at: isoNow, finished_at: isoNow, error: null },
    ],
  }

  let deployments: Deployment[] = [initialDeployment]
  let tasks: Task[] = []
  const taskAttempts: Record<string, AttemptRecord[]> = {}

  let autoSchedule: AutoSchedule = {
    enabled: false,
    timezone: 'UTC',
    start_time: '02:00',
    end_time: '08:00',
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    policy: null,
    template_id: null,
    active_now: false,
    current_window_start: null,
    current_window_end: null,
    next_window_start: null,
    next_window_end: null,
    last_window_key: null,
    last_triggered_at: null,
    last_task_id: null,
    last_checked_at: null,
    last_outcome: null,
    last_error: null,
    updated_at: null,
  }

  let settings: Settings = {
    policy: DEFAULT_POLICY,
    max_concurrent_requests: 1,
    max_sessions: 1,
    run_minutes: 120,
    max_session_cu: 30,
    reserve_cu: 50,
    claim_minutes: 15,
    release_on_deploy_failure: true,
  }

  let telegram: Telegram = {
    configured: true,
    enabled: true,
    connected: true,
    events: {
      'task.started': true,
      'task.succeeded': true,
      'task.timed_out': true,
      'task.failed': true,
      'deployment.started': true,
      'deployment.succeeded': true,
      'deployment.failed': true,
      'account.low_balance': true,
      'account.auth_expired': true,
      'session.stopping': true,
      'session.disconnected': true,
      'session.released': true,
    },
  }

  const passkeys: PasskeySummary[] = [
    {
      id: 'pk_01',
      label: '1Password Passkey',
      created_at: isoNow,
      last_used_at: isoNow,
    },
  ]

  const history: HistoryItem[] = [
    {
      task: {
        id: 'task_hist_01',
        account_id: account.id,
        policy: DEFAULT_POLICY,
        template_id: 'tpl_comfyui',
        status: 'succeeded',
        created_at: new Date(now - 35 * 60 * 1000).toISOString(),
        deadline: new Date(now + 85 * 60 * 1000).toISOString(),
        next_attempt_at: null,
        attempts: 2,
        current_gpu: 'L4',
        session_id: pilotSession.id,
        error: null,
        finished_at: new Date(now - 30 * 60 * 1000).toISOString(),
      },
      session: pilotSession,
      wait_seconds: 300,
      measured_cu: 2.3,
    },
  ]

  const weekdayHourBuckets = buildWeekdayHourBuckets()

  const requests: ApiFetchMockHandle['requests'] = []

  function handleTemplateRoute(method: string, path: string, body: unknown): Response | null {
    if (method === 'GET' && path === '/templates') {
      const page: Page<Template> = { items: templates, total: templates.length }
      return jsonResponse(page)
    }

    if (method === 'POST' && path === '/templates') {
      const payload = body as TemplateInput
      const created: Template = {
        id: `tpl_created_${templates.length + 1}`,
        name: payload.name,
        kind: payload.kind,
        parameters: payload.parameters ?? {},
        plugin: payload.plugin ?? null,
        is_default: false,
        updated_at: new Date().toISOString(),
      }
      templates.push(created)
      templatePlans[created.id] = {
        kind: created.kind,
        simulation_only: true,
        deployable: created.kind !== 'minimax_h3',
        required_files: [],
        services:
          created.kind === 'comfyui'
            ? [`127.0.0.1:${String(created.parameters.port ?? 8188)}`]
            : [],
        skipped_stages: [],
        blockers: created.kind === 'minimax_h3' ? ['plugin_untrusted'] : [],
      }
      return jsonResponse(created, 201)
    }

    const updateTplMatch = path.match(/^\/templates\/([^/]+)$/)
    if (method === 'PUT' && updateTplMatch) {
      const payload = body as TemplateInput
      const idx = templates.findIndex((t) => t.id === updateTplMatch[1])
      if (idx === -1) {
        return jsonResponse(
          { code: 'not_found', message: 'Template not found', request_id: 'req_test_404', retry_after_seconds: null },
          404,
        )
      }
      const updated: Template = {
        ...templates[idx],
        name: payload.name,
        kind: payload.kind,
        parameters: payload.parameters ?? {},
        plugin: payload.plugin ?? null,
        updated_at: new Date().toISOString(),
      }
      templates[idx] = updated
      if (updated.kind === 'comfyui') {
        templatePlans[updated.id] = {
          ...(templatePlans[updated.id] ?? templatePlans.tpl_comfyui),
          services: [`127.0.0.1:${String(updated.parameters.port ?? 8188)}`],
        }
      }
      return jsonResponse(updated)
    }

    if (method === 'DELETE' && updateTplMatch) {
      const idx = templates.findIndex((t) => t.id === updateTplMatch[1])
      if (idx === -1) {
        return jsonResponse(
          { code: 'not_found', message: 'Template not found', request_id: 'req_test_404', retry_after_seconds: null },
          404,
        )
      }
      const [removed] = templates.splice(idx, 1)
      const ack: Ack = { id: removed.id, ok: true }
      return jsonResponse(ack)
    }

    const planMatch = path.match(/^\/templates\/([^/]+)\/plan$/)
    if (method === 'GET' && planMatch) {
      const plan = templatePlans[planMatch[1]] ?? templatePlans.tpl_clean
      return jsonResponse(plan)
    }

    return null
  }

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const parsed = new URL(rawUrl, 'http://localhost:5173')
    const path = parsed.pathname.replace(/^\/api\/v1/, '')
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers = new Headers(init?.headers)
    const body = typeof init?.body === 'string' && init.body.length > 0 ? JSON.parse(init.body) : undefined

    requests.push({
      url: rawUrl,
      path,
      searchParams: parsed.searchParams,
      method,
      headers,
      body,
    })

    if (method === 'GET' && path === '/system/health') {
      return jsonResponse(health)
    }

    if (method === 'GET' && path === '/auth/session') {
      const authStatus: AuthSessionStatus = {
        authenticated: true,
        method: 'cookie',
        passkey_registered: true,
        passkey_supported: true,
        rp_id: 'localhost',
      }
      return jsonResponse(authStatus)
    }

    if (method === 'GET' && path === '/auth/passkeys') {
      const page: Page<PasskeySummary> = { items: passkeys, total: passkeys.length }
      return jsonResponse(page)
    }

    if (method === 'GET' && path === '/dashboard') {
      const dashboard: Dashboard = {
        health,
        account,
        task: options.dashboardTask !== undefined ? options.dashboardTask : (tasks[0] ?? null),
        session: options.dashboardSession !== undefined ? options.dashboardSession : pilotSession,
        last_deployment: deployments[0] ?? null,
      }
      return jsonResponse(dashboard)
    }

    if (method === 'GET' && path === '/accounts') {
      const page: Page<Account> = { items: [account], total: 1 }
      return jsonResponse(page)
    }

    if (method === 'GET' && path === '/gpus') {
      const page: Page<Hardware> = { items: gpus, total: gpus.length }
      return jsonResponse(page)
    }

    if (method === 'GET' && path === '/plugins/schemas') {
      const kindFilter = parsed.searchParams.get('kind')
      const filtered = kindFilter ? pluginSchemas.filter((s) => s.kind === kindFilter) : pluginSchemas
      const page: Page<PluginSchema> = { items: filtered, total: filtered.length }
      return jsonResponse(page)
    }

    if (method === 'GET' && path === '/scheduler/schedule') {
      return jsonResponse(autoSchedule)
    }

    if (method === 'PUT' && path === '/scheduler/schedule') {
      const payload = body as AutoScheduleInput
      autoSchedule = {
        ...autoSchedule,
        ...payload,
        updated_at: new Date().toISOString(),
      }
      return jsonResponse(autoSchedule)
    }

    if (method === 'POST' && path === '/scheduler/preflight') {
      const payload = body as ScheduleRequest
      const preflight: Preflight = {
        provider: health.provider === 'colab' ? 'colab' : 'mock',
        account_id: payload.account_id,
        checked_at: new Date().toISOString(),
        allowed: true,
        balance_cu: account.balance_cu,
        reserve_cu: settings.reserve_cu,
        budget_cu: settings.max_session_cu,
        run_minutes: settings.run_minutes,
        claim_minutes: settings.claim_minutes,
        retry_at: null,
        blockers: [],
        candidates: (payload.policy?.priority ?? DEFAULT_POLICY.priority).map((c) => ({
          gpu: c.gpu,
          min_vram_mib: c.min_vram_mib,
          rate: { source: 'estimated', cu_per_hour: 4.82, observed_at: isoNow },
          affordable_seconds: 14400,
          projected_cu: 9.64,
          blockers: [],
        })),
      }
      return jsonResponse(preflight)
    }

    if (method === 'GET' && path === '/scheduler/tasks') {
      const page: Page<Task> = { items: tasks, total: tasks.length }
      return jsonResponse(page)
    }

    if (method === 'POST' && path === '/scheduler/tasks') {
      const payload = body as ScheduleRequest
      const policy = payload.policy ?? DEFAULT_POLICY
      const firstGpu: Gpu = policy.priority[0]?.gpu ?? 'G4'
      const created: Task = {
        id: `task_live_${tasks.length + 1}`,
        account_id: payload.account_id,
        policy,
        template_id: payload.template_id ?? null,
        status: 'waiting',
        created_at: new Date().toISOString(),
        deadline: new Date(Date.now() + policy.max_wait_seconds * 1000).toISOString(),
        next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
        attempts: 1,
        current_gpu: firstGpu,
        session_id: null,
        error: null,
        finished_at: null,
      }
      tasks = [created, ...tasks]
      taskAttempts[created.id] = [
        {
          id: `att_${created.id}_1`,
          task_id: created.id,
          number: 1,
          gpu: firstGpu,
          status: 'waiting',
          started_at: created.created_at,
          finished_at: created.created_at,
          error: 'capacity_exhausted',
          next_attempt_at: created.next_attempt_at,
          observed_count: 0,
          allocated_gpu: null,
          vram_mib: null,
        },
      ]
      return jsonResponse(created, 201)
    }

    const attemptsMatch = path.match(/^\/scheduler\/tasks\/([^/]+)\/attempts$/)
    if (method === 'GET' && attemptsMatch) {
      const items = taskAttempts[attemptsMatch[1]] ?? []
      const page: Page<AttemptRecord> = { items, total: items.length }
      return jsonResponse(page)
    }

    if (method === 'GET' && /^\/scheduler\/tasks\/[^/]+\/logs$/.test(path)) {
      const page: Page<Log> = { items: [], total: 0 }
      return jsonResponse(page)
    }

    const adjustWaitHandled = handleMockAdjustWait(method, path, body, tasks)
    if (adjustWaitHandled) {
      tasks = adjustWaitHandled.nextTasks
      return adjustWaitHandled.response
    }

    if (method === 'GET' && path === '/sessions') {
      const page: Page<Session> = { items: sessions, total: sessions.length }
      return jsonResponse(page)
    }

    const metricsMatch = path.match(/^\/sessions\/([^/]+)\/metrics$/)
    if (method === 'GET' && metricsMatch) {
      const found = sessions.find((s) => s.id === metricsMatch[1])
      return jsonResponse(found ? found.metrics : pilotMetrics)
    }

    if (method === 'GET' && /^\/sessions\/[^/]+\/logs$/.test(path)) {
      const page: Page<Log> = { items: [], total: 0 }
      return jsonResponse(page)
    }

    const templateResponse = handleTemplateRoute(method, path, body)
    if (templateResponse) {
      return templateResponse
    }

    if (method === 'GET' && path === '/deployments') {
      const page: Page<Deployment> = { items: deployments, total: deployments.length }
      return jsonResponse(page)
    }

    if (method === 'GET' && path === '/deployments/last') {
      return jsonResponse(deployments[0] ?? initialDeployment)
    }

    if (method === 'GET' && /^\/deployments\/[^/]+\/logs$/.test(path)) {
      const page: Page<Log> = { items: [], total: 0 }
      return jsonResponse(page)
    }

    if (method === 'POST' && path === '/deployments') {
      const payload = body as DeployRequest
      const tpl = templates.find((t) => t.id === payload.template_id) ?? templates[1]
      const dep: Deployment = {
        id: `dep_run_${deployments.length + 1}`,
        session_id: payload.session_id,
        template_id: payload.template_id,
        configuration: {
          name: tpl.name,
          kind: tpl.kind,
          parameters: tpl.parameters,
          plugin: tpl.plugin,
        },
        status: 'running',
        created_at: new Date().toISOString(),
        finished_at: null,
        error: null,
        stages: [
          { name: 'acquire_runtime', status: 'succeeded', started_at: isoNow, finished_at: isoNow, error: null },
          { name: 'check_hardware', status: 'running', started_at: isoNow, finished_at: null, error: null },
          { name: 'install_dependencies', status: 'pending', started_at: null, finished_at: null, error: null },
          { name: 'download_model', status: 'pending', started_at: null, finished_at: null, error: null },
          { name: 'start_service', status: 'pending', started_at: null, finished_at: null, error: null },
          { name: 'health_check', status: 'pending', started_at: null, finished_at: null, error: null },
          { name: 'complete', status: 'pending', started_at: null, finished_at: null, error: null },
        ],
      }
      deployments = [dep, ...deployments]
      return jsonResponse(dep, 201)
    }

    const cancelDepMatch = path.match(/^\/deployments\/([^/]+)\/cancel$/)
    if (method === 'POST' && cancelDepMatch) {
      const target = deployments.find((d) => d.id === cancelDepMatch[1]) ?? deployments[0]
      const cancelled: Deployment = {
        ...target,
        status: 'cancelled',
        finished_at: new Date().toISOString(),
      }
      deployments = deployments.map((d) => (d.id === cancelled.id ? cancelled : d))
      return jsonResponse(cancelled)
    }

    if (method === 'GET' && path === '/history') {
      const page: Page<HistoryItem> = { items: history, total: history.length }
      return jsonResponse(page)
    }

    if (method === 'GET' && path === '/analytics') {
      const groupBy = parsed.searchParams.get('group_by')
      if (groupBy === 'weekday_hour') {
        const page: Page<Bucket> = {
          items: weekdayHourBuckets,
          total: weekdayHourBuckets.length,
        }
        return jsonResponse(page)
      }
      if (groupBy === 'gpu') {
        const items: Bucket[] = [
          { key: 'L4', requests: 12, successes: 10, success_ratio: 10 / 12, average_wait_seconds: 40, runtime_seconds: 7200, estimated_cu: 9.6, measured_cu: 9.2 },
          { key: 'A100', requests: 8, successes: 5, success_ratio: 5 / 8, average_wait_seconds: 95, runtime_seconds: 3600, estimated_cu: 11.7, measured_cu: 11.4 },
        ]
        return jsonResponse({ items, total: items.length })
      }
      const items: Bucket[] = [
        { key: '2026-01-14', requests: 4, successes: 3, success_ratio: 0.75, average_wait_seconds: 45, runtime_seconds: 3600, estimated_cu: 4.8, measured_cu: 4.6 },
      ]
      return jsonResponse({ items, total: items.length })
    }

    if (method === 'GET' && path === '/telegram') {
      return jsonResponse(telegram)
    }

    if (method === 'PUT' && path === '/telegram') {
      const payload = body as ToggleRequest
      telegram = {
        ...telegram,
        enabled: payload.enabled,
        events: { ...telegram.events, ...(payload.events ?? {}) },
      }
      return jsonResponse(telegram)
    }

    if (method === 'POST' && path === '/telegram/test') {
      const ack: Ack = { id: 'tg_test_01', ok: true }
      return jsonResponse(ack)
    }

    if (method === 'GET' && path === '/settings') {
      return jsonResponse(settings)
    }

    if (method === 'PUT' && path === '/settings') {
      settings = body as Settings
      return jsonResponse(settings)
    }

    return jsonResponse(
      { code: 'not_found', message: `Unhandled test route: ${method} ${path}`, request_id: 'req_test_404', retry_after_seconds: null },
      404,
    )
  })

  vi.stubGlobal('fetch', fetchMock)

  return {
    fetchMock,
    requests,
    restore: () => {
      vi.unstubAllGlobals()
    },
  }
}
