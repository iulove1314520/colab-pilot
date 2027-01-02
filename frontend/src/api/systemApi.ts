import { openapiRequest } from './client'
import type {
  Ack,
  AnalyticsQueryParams,
  Bucket,
  HistoryItem,
  HistoryQueryParams,
  Page,
  Settings,
  Telegram,
  ToggleRequest,
} from '@/types/api'

export const systemApi = {
  getHistory(params: HistoryQueryParams): Promise<Page<HistoryItem>> {
    return openapiRequest('get', '/api/v1/history', { query: params })
  },

  getAnalytics(params: AnalyticsQueryParams): Promise<Page<Bucket>> {
    return openapiRequest('get', '/api/v1/analytics', { query: params })
  },

  getTelegram(): Promise<Telegram> {
    return openapiRequest('get', '/api/v1/telegram')
  },

  updateTelegram(body: ToggleRequest): Promise<Telegram> {
    return openapiRequest('put', '/api/v1/telegram', { body })
  },

  /**
   * Explicitly triggered ONLY by operator click. Never auto-invoked on page load.
   * Sends no request body and attaches a fresh Idempotency-Key.
   */
  testTelegram(idempotencyKey?: string): Promise<Ack> {
    return openapiRequest('post', '/api/v1/telegram/test', {
      idempotencyKey,
    })
  },

  getSettings(): Promise<Settings> {
    return openapiRequest('get', '/api/v1/settings')
  },

  updateSettings(body: Settings): Promise<Settings> {
    return openapiRequest('put', '/api/v1/settings', { body })
  },
}
