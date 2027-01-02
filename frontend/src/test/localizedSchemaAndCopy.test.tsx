import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { DeployConfigPanel } from '@/components/deploy/DeployConfigPanel'
import { PluginSchemaCatalog } from '@/components/deploy/PluginSchemaCatalog'
import { SchemaForm } from '@/components/deploy/SchemaForm'
import {
  formatCredentialNeed,
  formatSchemaParamValue,
  validateSchemaParams,
} from '@/components/deploy/schemaUtils'
import { TemplateCard } from '@/components/templates/TemplateCard'
import type {
  DeploymentPlan,
  JsonSchemaObject,
  PluginSchema,
  Session,
  Template,
} from '@/types/api'

const COMFYUI_SCHEMA: PluginSchema = {
  kind: 'comfyui',
  source: 'pilot',
  can_save: true,
  deployable: true,
  needs: [],
  parameters_schema: {
    type: 'object',
    properties: {
      precision: {
        type: 'string',
        title: '计算精度',
        description: '默认自动匹配当前 GPU 支持的最佳精度',
        default: 'auto',
        enum: ['auto', 'fp16', 'bf16'],
        'x-enum-labels': {
          auto: '自动选择 (auto)',
          fp16: '半精度 (fp16)',
          bf16: 'BF16 (bf16)',
        },
      },
      low_vram: {
        type: 'boolean',
        title: '低显存模式',
        description: '降低显存占用，适合中低显存实例',
        default: false,
      },
    },
  },
}

const LLAMA_SCHEMA: JsonSchemaObject = {
  type: 'object',
  required: ['model_file'],
  properties: {
    model_file: {
      type: 'string',
      title: 'GGUF 模型文件名',
      description: '仅填写实例模型目录内的文件名，须以 .gguf 结尾',
      minLength: 6,
      maxLength: 160,
      pattern: '^[A-Za-z0-9_][A-Za-z0-9._-]*\\.gguf$',
      'x-placeholder': '例如：Qwen2.5-7B-Instruct-Q4_K_M.gguf',
      'x-pattern-hint': '须以字母、数字或下划线开头，并以 .gguf 结尾',
    },
    context_size: {
      type: 'integer',
      title: '上下文长度',
      default: 4096,
      minimum: 512,
      maximum: 131072,
      'x-unit': 'tokens',
      'x-placeholder': '例如：4096',
    },
  },
}

function makeSession(id: string, status: Session['status'], gpu: Session['gpu']): Session {
  const iso = '2026-06-01T10:00:00Z'
  return {
    id,
    account_id: 'acc_1',
    task_id: 'task_1',
    ownership: 'pilot',
    status,
    gpu,
    region: 'us-central1',
    metrics: {
      source: 'mock',
      sampled_at: iso,
      gpu_name: gpu ? `NVIDIA ${gpu}` : null,
      vram_total_mib: 23034,
      vram_used_mib: 2048,
      gpu_percent: 12,
      cpu_percent: 10,
      memory_percent: 20,
      disk_percent: 15,
    },
    rate: { source: 'estimated', cu_per_hour: 4.82, observed_at: iso },
    estimated_cu: 0.5,
    started_at: iso,
    uptime_seconds: 600,
    claim_by: null,
    stop_at: null,
    ended_at: null,
    watchdog: 'armed',
    access: 'private_tunnel',
  }
}

describe('Localized schema metadata, pattern hints, instance selector, and template chips', () => {
  it('renders localized enum labels, placeholders, units, and helper text while submitting canonical values', () => {
    const onChange = vi.fn()
    render(
      <SchemaForm
        schema={COMFYUI_SCHEMA.parameters_schema}
        values={{ precision: 'auto', low_vram: false }}
        onChange={onChange}
      />,
    )

    const select = screen.getByLabelText('计算精度') as HTMLSelectElement
    expect(screen.getByText('默认自动匹配当前 GPU 支持的最佳精度')).toBeInTheDocument()
    expect(within(select).getByRole('option', { name: '自动选择 (auto)' })).toHaveValue('auto')
    expect(within(select).getByRole('option', { name: '半精度 (fp16)' })).toHaveValue('fp16')
    expect(within(select).getByRole('option', { name: 'BF16 (bf16)' })).toHaveValue('bf16')

    fireEvent.change(select, { target: { value: 'fp16' } })
    expect(onChange).toHaveBeenCalledWith({ precision: 'fp16', low_vram: false })

    expect(screen.getByText('低显存模式')).toBeInTheDocument()
    expect(screen.getByText('降低显存占用，适合中低显存实例')).toBeInTheDocument()
  })

  it('renders placeholders and unit hints on text/numeric fields and falls back gracefully when extensions are omitted', () => {
    const { rerender } = render(
      <SchemaForm
        schema={LLAMA_SCHEMA}
        values={{ model_file: '', context_size: 4096 }}
        onChange={vi.fn()}
      />,
    )

    const modelInput = screen.getByPlaceholderText('例如：Qwen2.5-7B-Instruct-Q4_K_M.gguf')
    expect(modelInput).toBeInTheDocument()
    expect(screen.getByText('（tokens）')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('例如：4096')).toBeInTheDocument()

    // Fallback without extension metadata
    rerender(
      <SchemaForm
        schema={{
          type: 'object',
          properties: {
            custom_mode: { type: 'string', enum: ['fast', 'accurate'] },
          },
        }}
        values={{ custom_mode: 'fast' }}
        onChange={vi.fn()}
      />,
    )
    const fallbackSelect = screen.getByLabelText('custom_mode')
    expect(within(fallbackSelect).getByRole('option', { name: 'fast' })).toHaveValue('fast')
    expect(within(fallbackSelect).getByRole('option', { name: 'accurate' })).toHaveValue('accurate')
  })

  it('uses x-pattern-hint or plain Chinese fallback on regex validation failure without leaking raw regex', () => {
    const withHint = validateSchemaParams(LLAMA_SCHEMA, {
      model_file: '../bad-model.bin',
      context_size: 4096,
    })
    expect(withHint.model_file).toBe(
      'GGUF 模型文件名：须以字母、数字或下划线开头，并以 .gguf 结尾',
    )
    expect(withHint.model_file).not.toContain('^[A-Za-z0-9_]')

    const withoutHint = validateSchemaParams(
      {
        type: 'object',
        properties: {
          tag: { type: 'string', title: '版本标签', pattern: '^v\\d+$' },
        },
      },
      { tag: 'invalid' },
    )
    expect(withoutHint.tag).toBe('版本标签 格式不符合要求')
    expect(withoutHint.tag).not.toContain('^v\\d+$')
  })

  it('formats target instance dropdown as GPU · 状态 · 8-char shortId and cleans plan preview copy', () => {
    const session = makeSession('e444d6fa9123456789abcdef01234567', 'active', 'L4')
    const unclaimed = makeSession('a1b2c3d49123456789abcdef01234567', 'unclaimed', 'A100')
    const plan: DeploymentPlan = {
      kind: 'comfyui',
      simulation_only: true,
      deployable: true,
      required_files: ['models/checkpoints/sdxl.safetensors'],
      services: ['127.0.0.1:8188'],
      skipped_stages: [],
      blockers: [],
    }

    render(
      <MemoryRouter>
        <DeployConfigPanel
          schema={{
            activeSchema: COMFYUI_SCHEMA,
            isMockProvider: true,
          }}
          session={{
            activePilotSessions: [session, unclaimed],
            selectedSessionId: session.id,
            selectedSession: session,
          }}
          draft={{
            matchingTemplates: [],
            selectedTemplateId: '',
            selectedTemplate: null,
            isCustomMode: true,
            isDirty: false,
            dirtyKeys: new Set(),
            templatePlan: plan,
            draftName: '',
            formValues: { precision: 'auto', low_vram: false },
            formErrors: {},
          }}
          actions={{
            onSelectSession: vi.fn(),
            onSelectTemplate: vi.fn(),
            onResetToSaved: vi.fn(),
            onDraftNameChange: vi.fn(),
            onFormValuesChange: vi.fn(),
            onSaveAsNewTemplate: vi.fn(),
            onUpdateTemplate: vi.fn(),
            onClaimSession: vi.fn(),
            onDeploy: vi.fn(),
          }}
          pending={{
            isSavingTemplate: false,
            isUpdatingTemplate: false,
            isClaimingSession: false,
            isDeploying: false,
          }}
        />
      </MemoryRouter>,
    )

    const sessionSelect = screen.getByLabelText('目标运行实例（仅托管实例）')
    expect(
      within(sessionSelect).getByRole('option', { name: 'L4 · 运行中 · e444d6fa' }),
    ).toHaveValue(session.id)
    expect(
      within(sessionSelect).getByRole('option', { name: 'A100 · 待接管 · a1b2c3d4' }),
    ).toHaveValue(unclaimed.id)

    expect(screen.getByText('所需模型与文件（部署时校验）')).toBeInTheDocument()
    expect(screen.getByText('仅限实例本地访问的服务（不开放公网）')).toBeInTheDocument()
  })

  it('renders structured localized parameter chips on TemplateCard and falls back cleanly for schema-less custom templates', () => {
    const comfyTpl: Template = {
      id: 'tpl_1',
      name: 'ComfyUI 生产配置',
      kind: 'comfyui',
      parameters: { precision: 'auto', low_vram: false },
      plugin: null,
      is_default: false,
      updated_at: '2026-06-01T10:00:00Z',
    }
    const customTpl: Template = {
      id: 'tpl_2',
      name: '自定义插件模板',
      kind: 'plugin',
      parameters: { workers: 4, enabled: true },
      plugin: null,
      is_default: false,
      updated_at: '2026-06-01T10:00:00Z',
    }

    const noop = vi.fn()
    const { rerender } = render(
      <TemplateCard
        template={comfyTpl}
        schema={COMFYUI_SCHEMA}
        schemasLoaded
        isSettingDefault={false}
        isCopying={false}
        isExporting={false}
        onUse={noop}
        onEdit={noop}
        onSetDefault={noop}
        onCopy={noop}
        onExport={noop}
        onDelete={noop}
      />,
    )

    const chips = screen.getByLabelText('模板参数')
    expect(chips).toHaveTextContent('计算精度')
    expect(chips).toHaveTextContent('自动选择 (auto)')
    expect(chips).toHaveTextContent('低显存模式')
    expect(chips).toHaveTextContent('关闭')

    // Custom template without schema still renders readable key-value chips
    rerender(
      <TemplateCard
        template={customTpl}
        schema={undefined}
        schemasLoaded
        isSettingDefault={false}
        isCopying={false}
        isExporting={false}
        onUse={noop}
        onEdit={noop}
        onSetDefault={noop}
        onCopy={noop}
        onExport={noop}
        onDelete={noop}
      />,
    )
    const fallbackChips = screen.getByLabelText('模板参数')
    expect(fallbackChips).toHaveTextContent('workers')
    expect(fallbackChips).toHaveTextContent('4')
    expect(fallbackChips).toHaveTextContent('enabled')
    expect(fallbackChips).toHaveTextContent('开启')
  })

  it('formats credential keys and schema parameter units cleanly', () => {
    expect(formatCredentialNeed('hf_token')).toBe('Hugging Face 访问令牌')
    expect(formatCredentialNeed('custom_secret')).toBe('custom_secret')
    expect(formatSchemaParamValue(4096, LLAMA_SCHEMA.properties?.context_size)).toBe('4096 tokens')

    render(
      <PluginSchemaCatalog
        schemas={[
          {
            kind: 'minimax_h3',
            source: 'pilot',
            can_save: true,
            deployable: false,
            needs: ['hf_token'],
            parameters_schema: { type: 'object', properties: {} },
          },
        ]}
        selectedKind="minimax_h3"
        isMockProvider
        onSelectKind={vi.fn()}
      />,
    )
    expect(screen.getByText('需凭据：Hugging Face 访问令牌')).toBeInTheDocument()
    expect(screen.queryByText(/hf_token/)).not.toBeInTheDocument()
  })
})
