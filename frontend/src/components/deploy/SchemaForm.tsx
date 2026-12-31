import { Input, Label, SelectField } from '@/components/ui/Input'
import { Switch } from '@/components/ui/Switch'
import { cn } from '@/lib/utils'
import type { JsonSchemaObject, ScalarParamValue } from '@/types/api'

interface SchemaFormProps {
  schema: JsonSchemaObject
  values: Record<string, ScalarParamValue>
  errors?: Record<string, string>
  dirtyKeys?: ReadonlySet<string>
  onChange: (next: Record<string, ScalarParamValue>) => void
  idPrefix?: string
}

function FieldLabel({
  htmlFor,
  label,
  required,
}: {
  htmlFor: string
  label: string
  required: boolean
}) {
  return (
    <Label htmlFor={htmlFor}>
      {label}
      {required ? <span className="ml-0.5 text-status-danger">*</span> : null}
    </Label>
  )
}

export function SchemaForm({
  schema,
  values,
  errors = {},
  dirtyKeys,
  onChange,
  idPrefix = 'schema',
}: SchemaFormProps) {
  const entries = Object.entries(schema.properties ?? {})
  const required = new Set(schema.required ?? [])

  if (entries.length === 0) {
    return (
      <p className="rounded-md border border-border-subtle bg-bg-inset px-3 py-2.5 text-xs text-text-tertiary">
        此应用类型无需额外参数配置。
      </p>
    )
  }

  const updateKey = (key: string, value: ScalarParamValue) => {
    onChange({ ...values, [key]: value })
  }

  return (
    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
      {entries.map(([key, prop]) => {
        const val = values[key] ?? prop.default ?? ''
        const label = prop.title ?? key
        const isReq = required.has(key)
        const err = errors[key]
        const dirtyInputClass = dirtyKeys?.has(key) ? 'border-accent ring-1 ring-accent/25' : undefined
        const inputId = `${idPrefix}-${key}`

        if (prop.type === 'boolean') {
          return (
            <div
              key={key}
              className={cn(
                'sm:col-span-2 flex items-center justify-between rounded-md border border-border-subtle bg-bg-subtle/40 px-3 py-2.5',
                dirtyInputClass,
              )}
            >
              <div>
                <div className="text-xs font-medium text-text-primary">{label}</div>
                {prop.description ? (
                  <div className="text-[11px] text-text-tertiary">{prop.description}</div>
                ) : null}
              </div>
              <Switch
                id={inputId}
                aria-label={label}
                checked={Boolean(val)}
                onCheckedChange={(checked) => updateKey(key, checked)}
              />
            </div>
          )
        }

        if (prop.enum && prop.enum.length > 0) {
          return (
            <div key={key}>
              <FieldLabel htmlFor={inputId} label={label} required={isReq} />
              <SelectField
                id={inputId}
                className={dirtyInputClass}
                value={String(val)}
                onChange={(e) => updateKey(key, e.target.value)}
              >
                {prop.enum.map((opt) => (
                  <option key={String(opt)} value={String(opt)}>
                    {String(opt)}
                  </option>
                ))}
              </SelectField>
              {err ? <p className="mt-1 text-[11px] text-status-danger">{err}</p> : null}
            </div>
          )
        }

        if (prop.type === 'integer' || prop.type === 'number') {
          return (
            <div key={key}>
              <FieldLabel htmlFor={inputId} label={label} required={isReq} />
              <Input
                id={inputId}
                type="number"
                className={cn('mono-num', dirtyInputClass)}
                min={prop.minimum}
                max={prop.maximum}
                step={prop.type === 'integer' ? 1 : 'any'}
                value={val === '' ? '' : Number(val)}
                onChange={(e) =>
                  updateKey(
                    key,
                    e.target.value === '' ? '' : Number(e.target.value),
                  )
                }
              />
              {err ? <p className="mt-1 text-[11px] text-status-danger">{err}</p> : null}
            </div>
          )
        }

        return (
          <div key={key} className="sm:col-span-2">
            <FieldLabel htmlFor={inputId} label={label} required={isReq} />
            <Input
              id={inputId}
              type="text"
              className={cn('font-mono', dirtyInputClass)}
              placeholder={prop.pattern ? `匹配 ${prop.pattern}` : undefined}
              value={String(val)}
              onChange={(e) => updateKey(key, e.target.value)}
            />
            {err ? <p className="mt-1 text-[11px] text-status-danger">{err}</p> : null}
          </div>
        )
      })}
    </div>
  )
}
