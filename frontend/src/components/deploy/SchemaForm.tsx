import { formatSchemaEnumOption } from '@/components/deploy/schemaUtils'
import { Input, Label, SelectField } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { Switch } from '@/components/ui/Switch'
import { cn } from '@/lib/utils'
import type { JsonSchemaObject, JsonSchemaProperty, ScalarParamValue } from '@/types/api'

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
  unit,
  dirty,
}: {
  htmlFor: string
  label: string
  required: boolean
  unit?: string
  dirty?: boolean
}) {
  return (
    <Label htmlFor={htmlFor}>
      {label}
      {unit ? <span className="ml-1 font-normal text-text-tertiary">（{unit}）</span> : null}
      {required ? <span className="ml-0.5 text-status-danger">*</span> : null}
      {dirty ? (
        <span
          className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-status-warn align-middle"
          title="已修改"
          aria-hidden="true"
        />
      ) : null}
    </Label>
  )
}

function FieldFooter({ description, error }: { description?: string; error?: string }) {
  return (
    <>
      {description ? (
        <p className="mt-1 text-caption text-text-tertiary">{description}</p>
      ) : null}
      {error ? <p className="mt-1 text-caption text-status-danger">{error}</p> : null}
    </>
  )
}

function resolveNumericFieldValues(
  prop: JsonSchemaProperty,
  val: ScalarParamValue,
): { numericValue: number; numericFallback: number } {
  const numericFallback =
    typeof prop.default === 'number' && Number.isFinite(prop.default)
      ? prop.default
      : (prop.minimum ?? 0)
  const parsedVal = typeof val === 'number' ? val : Number(val)
  const numericValue =
    val !== '' && Number.isFinite(parsedVal) ? parsedVal : numericFallback
  return { numericValue, numericFallback }
}

interface SchemaFieldProps {
  fieldKey: string
  prop: JsonSchemaProperty
  val: ScalarParamValue
  isReq: boolean
  err?: string
  dirtyInputClass?: string
  inputId: string
  onUpdate: (key: string, value: ScalarParamValue) => void
}

function SchemaField({
  fieldKey,
  prop,
  val,
  isReq,
  err,
  dirtyInputClass,
  inputId,
  onUpdate,
}: SchemaFieldProps) {
  const label = prop.title ?? fieldKey
  const isDirty = Boolean(dirtyInputClass)

  if (prop.type === 'boolean') {
    return (
      <div
        className={cn(
          'sm:col-span-2 flex items-center justify-between rounded-md border border-border-subtle bg-bg-subtle/40 px-3 py-2.5',
          dirtyInputClass,
        )}
      >
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium text-text-primary">
            <span>{label}</span>
            {isDirty ? (
              <span
                className="h-1.5 w-1.5 rounded-full bg-status-warn"
                title="已修改"
                aria-hidden="true"
              />
            ) : null}
          </div>
          {prop.description ? (
            <div className="text-caption text-text-tertiary">{prop.description}</div>
          ) : null}
        </div>
        <Switch
          id={inputId}
          aria-label={label}
          checked={Boolean(val)}
          onCheckedChange={(checked) => onUpdate(fieldKey, checked)}
        />
      </div>
    )
  }

  if (prop.enum && prop.enum.length > 0) {
    return (
      <div>
        <FieldLabel htmlFor={inputId} label={label} required={isReq} unit={prop['x-unit']} dirty={isDirty} />
        <SelectField
          id={inputId}
          className={dirtyInputClass}
          value={String(val)}
          onChange={(e) => onUpdate(fieldKey, e.target.value)}
        >
          {prop.enum.map((opt) => (
            <option key={String(opt)} value={String(opt)}>
              {formatSchemaEnumOption(prop, opt)}
            </option>
          ))}
        </SelectField>
        <FieldFooter description={prop.description} error={err} />
      </div>
    )
  }

  if (prop.type === 'integer' || prop.type === 'number') {
    const { numericValue, numericFallback } = resolveNumericFieldValues(prop, val)
    return (
      <div>
        <FieldLabel htmlFor={inputId} label={label} required={isReq} unit={prop['x-unit']} dirty={isDirty} />
        <NumberInput
          id={inputId}
          className={cn('mono-num', dirtyInputClass)}
          min={prop.minimum}
          max={prop.maximum}
          integer={prop.type === 'integer'}
          step={prop.type === 'integer' ? 1 : 'any'}
          fallback={numericFallback}
          placeholder={prop['x-placeholder']}
          value={numericValue}
          error={err}
          onValueChange={(next) => onUpdate(fieldKey, next)}
        />
        <FieldFooter description={prop.description} />
      </div>
    )
  }

  return (
    <div className="sm:col-span-2">
      <FieldLabel htmlFor={inputId} label={label} required={isReq} unit={prop['x-unit']} dirty={isDirty} />
      <Input
        id={inputId}
        type="text"
        className={cn('font-mono', dirtyInputClass)}
        placeholder={prop['x-placeholder']}
        value={String(val)}
        onChange={(e) => onUpdate(fieldKey, e.target.value)}
      />
      <FieldFooter description={prop.description} error={err} />
    </div>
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
      {entries.map(([key, prop]) => (
        <SchemaField
          key={key}
          fieldKey={key}
          prop={prop}
          val={values[key] ?? prop.default ?? ''}
          isReq={required.has(key)}
          err={errors[key]}
          dirtyInputClass={
            dirtyKeys?.has(key) ? 'border-accent ring-1 ring-accent/25' : undefined
          }
          inputId={`${idPrefix}-${key}`}
          onUpdate={updateKey}
        />
      ))}
    </div>
  )
}
