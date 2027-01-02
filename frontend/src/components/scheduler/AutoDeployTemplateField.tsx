import { RotateCcw, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Label, SelectField } from '@/components/ui/Input'
import { KIND_LABELS } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'
import type { Template } from '@/types/api'
import type { BoundTemplateIssue } from './templateSelectionUtils'

interface AutoDeployTemplateFieldProps {
  id: string
  templateId: string | null
  deployableTemplates: Template[]
  draftTemplateCount: number
  templateIssue: BoundTemplateIssue | null
  isBlocking?: boolean
  onChange: (templateId: string | null) => void
}

export function AutoDeployTemplateField({
  id,
  templateId,
  deployableTemplates,
  draftTemplateCount,
  templateIssue,
  isBlocking = true,
  onChange,
}: AutoDeployTemplateFieldProps) {
  const invalidOptionLabel =
    templateIssue?.reason === 'non_deployable'
      ? `${templateIssue.templateName ?? templateIssue.templateId}（草稿，不可自动部署）`
      : '原绑定模板已删除（已失效）'

  return (
    <div>
      <Label htmlFor={id}>申请成功后自动部署模板</Label>
      <SelectField
        id={id}
        value={templateId ?? ''}
        aria-invalid={templateIssue ? true : undefined}
        className={cn(
          templateIssue && 'border-status-warn focus:border-status-warn',
        )}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">不自动部署</option>
        {templateIssue ? (
          <option value={templateIssue.templateId} disabled>
            {invalidOptionLabel}
          </option>
        ) : null}
        {deployableTemplates.map((tpl) => (
          <option key={tpl.id} value={tpl.id}>
            {tpl.name}（{KIND_LABELS[tpl.kind]}）
          </option>
        ))}
      </SelectField>

      {draftTemplateCount > 0 ? (
        <p className="mt-1 text-caption text-text-tertiary">
          仅展示可自动部署的模板（已隐藏 {draftTemplateCount} 个草稿模板）
        </p>
      ) : null}

      {templateIssue ? (
        <div
          role="alert"
          data-testid="stale-template-notice"
          className="mt-2 flex items-start gap-2.5 rounded-lg border border-status-warn/35 bg-status-warn-bg px-3 py-2.5 text-xs leading-relaxed text-status-warn"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="font-semibold">
              {templateIssue.reason === 'non_deployable'
                ? `原绑定模板「${templateIssue.templateName ?? templateIssue.templateId}」为草稿状态，无法用于自动部署`
                : '原绑定的自动部署模板已被删除或不存在'}
            </div>
            <p className="text-caption leading-relaxed text-text-secondary">
              {isBlocking
                ? '请先重置为「不自动部署」或重新选择可用模板后再提交。'
                : '当前定时调度未启用，您可直接保存；若需启用，请先重置或更换可用模板。'}
            </p>
            <div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-7 border-status-warn/40 bg-bg-surface text-xs text-text-primary hover:bg-bg-subtle"
                onClick={() => onChange(null)}
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                重置为不自动部署
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
