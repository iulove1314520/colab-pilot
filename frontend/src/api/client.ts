import { formatErrorCode } from '@/lib/domainLabels'
import { classifyBrowserError } from '@/lib/errorFormatting'
import { API_BASE_URL } from '@/lib/env'
import type { ApiErrorBody, ErrorCode } from '@/types/api'

export interface ApiAuthHandlers {
  getOperatorToken: () => string
  onSessionExpired: (reason: string) => void
}

let apiAuthHandlers: ApiAuthHandlers = {
  getOperatorToken: () => '',
  onSessionExpired: () => {},
}

export function configureApiAuth(handlers: ApiAuthHandlers): void {
  apiAuthHandlers = handlers
}

export class ApiError extends Error {
  status: number
  code: ErrorCode
  requestId: string | null
  retryAfterSeconds: number | null

  constructor(
    message: string,
    status: number,
    code: ErrorCode = 'internal_error',
    requestId: string | null = null,
    retryAfterSeconds: number | null = null,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.requestId = requestId
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `idem-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown
  query?: Record<string, string | number | boolean | undefined | null>
  idempotencyKey?: string
}

async function parseApiErrorResponse(
  res: Response,
  cleanPath: string,
  headerRequestId: string | null,
): Promise<ApiError> {
  let code: ErrorCode = res.status === 501 ? 'unsupported' : 'internal_error'
  let rawCode: string | null = null
  let rawMessage: string | null = null
  let requestId: string | null = headerRequestId
  let retryAfterSeconds: number | null = null

  const retryHeader = res.headers.get('Retry-After')
  if (retryHeader && /^\d+$/.test(retryHeader)) {
    retryAfterSeconds = Number(retryHeader)
  }

  try {
    const errBody = (await res.json()) as Partial<ApiErrorBody>
    if (errBody.code) {
      code = errBody.code
      rawCode = errBody.code
    }
    if (errBody.message) rawMessage = errBody.message
    if (errBody.request_id) requestId = errBody.request_id
    if (typeof errBody.retry_after_seconds === 'number') {
      retryAfterSeconds = errBody.retry_after_seconds
    }
  } catch {
    // ignore non-JSON error body
  }

  const isPublicAuthAttempt =
    cleanPath === '/auth/session' ||
    cleanPath === '/auth/session/login' ||
    cleanPath === '/auth/passkey/login/verify' ||
    cleanPath === '/auth/passkey/login/options'

  const isUnauthorized = res.status === 401 || code === 'unauthorized'

  let message: string
  if (isPublicAuthAttempt && isUnauthorized && cleanPath === '/auth/session/login') {
    message = 'Operator Token 无效，请检查后重试。'
  } else if (isPublicAuthAttempt && isUnauthorized && cleanPath === '/auth/passkey/login/verify') {
    message = 'Passkey 验证失败，请重试。'
  } else {
    const fallbackMessage = `请求失败 (${res.status})`
    message = formatErrorCode(rawCode ?? rawMessage ?? code, {
      retryAfterSeconds,
      fallback: fallbackMessage,
    })
  }

  if (isUnauthorized && !isPublicAuthAttempt) {
    apiAuthHandlers.onSessionExpired('管理端登录状态已失效，请重新登录。')
  }

  return new ApiError(message, res.status, code, requestId, retryAfterSeconds)
}

async function executeFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (err) {
    if (err instanceof ApiError) throw err
    const code = classifyBrowserError(err) ?? 'network_error'
    throw new ApiError(formatErrorCode(code), 0, code)
  }
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, query, headers, method = 'GET', idempotencyKey, ...rest } = options
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  let url = `${API_BASE_URL}${cleanPath}`

  if (query) {
    const params = new URLSearchParams()
    for (const [key, val] of Object.entries(query)) {
      if (val !== undefined && val !== null && val !== '') {
        params.set(key, String(val))
      }
    }
    const qs = params.toString()
    if (qs) url += `?${qs}`
  }

  const reqHeaders = new Headers(headers)
  if (body !== undefined) {
    reqHeaders.set('Content-Type', 'application/json')
  }

  // Send operator bearer token from memory on every HTTP request (including health)
  const operatorToken = apiAuthHandlers.getOperatorToken()
  if (operatorToken) {
    reqHeaders.set('Authorization', `Bearer ${operatorToken}`)
  }

  // Every write MUST carry an Idempotency-Key UUID per docs/frontend-integration.md
  const upperMethod = method.toUpperCase()
  if (upperMethod === 'POST' || upperMethod === 'PUT' || upperMethod === 'DELETE') {
    reqHeaders.set('Idempotency-Key', idempotencyKey ?? generateIdempotencyKey())
  }

  const res = await executeFetch(url, {
    ...rest,
    method: upperMethod,
    credentials: 'include',
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  const headerRequestId = res.headers.get('X-Request-ID')

  if (!res.ok) {
    throw await parseApiErrorResponse(res, cleanPath, headerRequestId)
  }

  if (res.status === 204) {
    return undefined as T
  }

  return (await res.json()) as T
}
