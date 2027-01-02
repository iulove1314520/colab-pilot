import type { JsonSchemaObject, JsonSchemaProperty, ScalarParamValue } from '@/types/api'

export const CREDENTIAL_LABELS: Record<string, string> = {
  hf_token: 'Hugging Face 访问令牌',
}

export function formatCredentialNeed(key: string): string {
  return CREDENTIAL_LABELS[key] ?? key
}

export function formatSchemaEnumOption(
  prop: JsonSchemaProperty | undefined,
  value: ScalarParamValue,
): string {
  const key = String(value)
  return prop?.['x-enum-labels']?.[key] ?? key
}

export function formatSchemaParamValue(
  value: ScalarParamValue,
  prop?: JsonSchemaProperty,
): string {
  if (typeof value === 'boolean') return value ? '开启' : '关闭'
  const enumLabel = prop?.['x-enum-labels']?.[String(value)]
  if (enumLabel) return enumLabel
  if (typeof value === 'number' && prop?.['x-unit']) {
    return `${value} ${prop['x-unit']}`
  }
  return String(value)
}

export function getSchemaDefaults(
  schema: JsonSchemaObject,
  existing?: Record<string, ScalarParamValue>,
): Record<string, ScalarParamValue> {
  const result: Record<string, ScalarParamValue> = {}
  const props = schema.properties ?? {}
  for (const [key, prop] of Object.entries(props)) {
    if (existing && existing[key] !== undefined) {
      result[key] = existing[key]
    } else if (prop.default !== undefined) {
      result[key] = prop.default
    } else if (prop.type === 'boolean') {
      result[key] = false
    } else if (prop.type === 'integer' || prop.type === 'number') {
      result[key] = prop.minimum ?? 0
    } else if (prop.enum && prop.enum.length > 0) {
      result[key] = prop.enum[0]
    } else {
      result[key] = ''
    }
  }
  return result
}

function validateStringField(
  prop: JsonSchemaProperty,
  label: string,
  str: string,
): string | undefined {
  if (prop.minLength !== undefined && str.length < prop.minLength) {
    return `${label} 长度不能少于 ${prop.minLength} 个字符`
  }
  if (prop.maxLength !== undefined && str.length > prop.maxLength) {
    return `${label} 长度不能超过 ${prop.maxLength} 个字符`
  }
  if (prop.pattern) {
    try {
      const re = new RegExp(prop.pattern)
      if (!re.test(str)) {
        const hint = prop['x-pattern-hint']?.trim()
        return hint ? `${label}：${hint}` : `${label} 格式不符合要求`
      }
    } catch {
      // ignore invalid regex
    }
  }
  return undefined
}

function validateNumericField(
  prop: JsonSchemaProperty,
  label: string,
  val: ScalarParamValue,
): string | undefined {
  const num = Number(val)
  if (Number.isNaN(num)) return `${label} 必须是数字`
  if (prop.type === 'integer' && !Number.isInteger(num)) return `${label} 必须是整数`
  if (prop.minimum !== undefined && num < prop.minimum) return `${label} 不能小于 ${prop.minimum}`
  if (prop.maximum !== undefined && num > prop.maximum) return `${label} 不能大于 ${prop.maximum}`
  return undefined
}

export function validateSchemaParams(
  schema: JsonSchemaObject,
  values: Record<string, ScalarParamValue>,
): Record<string, string> {
  const errors: Record<string, string> = {}
  const props = schema.properties ?? {}
  const required = new Set(schema.required ?? [])

  for (const [key, prop] of Object.entries(props)) {
    const val = values[key]
    const label = prop.title ?? key

    if (required.has(key) && (val === undefined || val === null || val === '')) {
      errors[key] = `${label} 为必填项`
      continue
    }

    if (val === undefined || val === '') continue

    if (prop.type === 'string') {
      const stringErr = validateStringField(prop, label, String(val))
      if (stringErr) errors[key] = stringErr
    }

    if (prop.type === 'integer' || prop.type === 'number') {
      const numericErr = validateNumericField(prop, label, val)
      if (numericErr) errors[key] = numericErr
    }

    if (prop.enum && prop.enum.length > 0 && !prop.enum.includes(val)) {
      errors[key] = `${label} 必须是允许的选项之一`
    }
  }

  return errors
}

export function pickAllowedSchemaParams(
  schema: JsonSchemaObject,
  values: Record<string, ScalarParamValue>,
): Record<string, ScalarParamValue> {
  const allowed: Record<string, ScalarParamValue> = {}
  const props = schema.properties ?? {}
  for (const [key, prop] of Object.entries(props)) {
    const raw = values[key]
    if (raw === undefined) continue
    if (prop.type === 'boolean') {
      allowed[key] = Boolean(raw)
    } else if (prop.type === 'integer') {
      allowed[key] = Math.trunc(Number(raw))
    } else if (prop.type === 'number') {
      allowed[key] = Number(raw)
    } else {
      allowed[key] = String(raw)
    }
  }
  return allowed
}

function isSchemaValueEqual(
  type: string | undefined,
  baseVal: ScalarParamValue | undefined,
  currVal: ScalarParamValue | undefined,
): boolean {
  if (type === 'boolean') {
    return Boolean(baseVal) === Boolean(currVal)
  }
  if (type === 'integer' || type === 'number') {
    if (baseVal === '' || currVal === '' || baseVal === undefined || currVal === undefined) {
      return baseVal === currVal
    }
    return Number(baseVal) === Number(currVal)
  }
  return String(baseVal ?? '') === String(currVal ?? '')
}

export function getDirtySchemaKeys(
  schema: JsonSchemaObject,
  baseline: Record<string, ScalarParamValue>,
  current: Record<string, ScalarParamValue>,
): Set<string> {
  const dirty = new Set<string>()
  const props = schema.properties ?? {}
  for (const [key, prop] of Object.entries(props)) {
    if (!isSchemaValueEqual(prop.type, baseline[key], current[key])) {
      dirty.add(key)
    }
  }
  return dirty
}
