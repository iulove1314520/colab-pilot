import type { ErrorCode } from '@/types/api'

const BROWSER_NETWORK_MESSAGE_RE =
  /^(?:typeerror:\s*)?(?:failed to fetch|load failed|fetch failed|network\s*error|networkerror\b|network request failed|the internet connection appears to be offline|a server with the specified hostname could not be found|the network connection was lost)/i

const NETWORK_CODE_TOKEN_RE =
  /\b(?:err_network|err_internet_disconnected|err_connection_refused|err_connection_reset|err_connection_timed_out|err_connection_closed|err_name_not_resolved|econnrefused|econnreset|etimedout|enotfound|enetunreach|ehostunreach|socket hang up)\b/i

const BROWSER_ABORT_MESSAGE_RE =
  /^(?:aborterror:\s*|timeouterror:\s*)?(?:the operation was aborted|the user aborted a request|signal is aborted|request aborted|the operation timed out|timeout exceeded)/i

const BROWSER_SYNTAX_MESSAGE_RE =
  /^(?:syntaxerror:\s*)?(?:unexpected token\b|unexpected end of json input|unexpected non-whitespace character after json|json\.parse:|expected property name or '}' in json|unterminated string in json)/i

export function classifyBrowserErrorMessage(message: string): ErrorCode | null {
  const trimmed = message.trim()
  if (!trimmed) return null
  if (BROWSER_ABORT_MESSAGE_RE.test(trimmed)) return 'timeout'
  if (BROWSER_NETWORK_MESSAGE_RE.test(trimmed) || NETWORK_CODE_TOKEN_RE.test(trimmed)) {
    return 'network_error'
  }
  return null
}

export function isRawBrowserSyntaxMessage(message: string): boolean {
  const trimmed = message.trim()
  return Boolean(trimmed && BROWSER_SYNTAX_MESSAGE_RE.test(trimmed))
}

export function getApiErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null
  if ('code' in error && typeof (error as { code?: unknown }).code === 'string') {
    const trimmed = (error as { code: string }).code.trim()
    return trimmed || null
  }
  return null
}

export function getApiErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null
  if ('status' in error && typeof (error as { status?: unknown }).status === 'number') {
    return (error as { status: number }).status
  }
  return null
}

export function isHttpStatus(error: unknown, status: number): boolean {
  return getApiErrorStatus(error) === status
}

export function getApiErrorMeta(error: unknown): { code: string | null; retryAfterSeconds: number | null } {
  const code = getApiErrorCode(error)
  if (code) {
    const rawRetry =
      error && typeof error === 'object' && 'retryAfterSeconds' in error
        ? (error as { retryAfterSeconds?: unknown }).retryAfterSeconds
        : null
    return { code, retryAfterSeconds: typeof rawRetry === 'number' ? rawRetry : null }
  }
  return { code: null, retryAfterSeconds: null }
}

export function getLocalizedErrorMessage(error: unknown): string | null {
  if (error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)) {
    return error.message.trim()
  }
  return null
}

export function isConflictError(error: unknown): boolean {
  return isHttpStatus(error, 409) || getApiErrorCode(error) === 'conflict'
}

export function classifyBrowserError(error: unknown): ErrorCode | null {
  if (!error || typeof error !== 'object') return null
  const name = 'name' in error && typeof error.name === 'string' ? error.name : ''
  if (name === 'AbortError' || name === 'TimeoutError') {
    return 'timeout'
  }
  const message =
    'message' in error && typeof error.message === 'string' ? error.message.trim() : ''
  const matched = classifyBrowserErrorMessage(message)
  if (matched) return matched
  return null
}
