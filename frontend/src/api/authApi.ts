import { openapiRequest } from './client'
import type {
  Account,
  Ack,
  AuthSessionStatus,
  Dashboard,
  Hardware,
  Health,
  OAuthExchangeRequest,
  OAuthStartResponse,
  Page,
  PasskeyList,
  PasskeyLoginVerifyRequest,
  PasskeyRegisterVerifyRequest,
  PasskeySummary,
  PluginSchema,
  PluginSchemasParams,
  TokenLoginRequest,
  WebAuthnOptionsJson,
} from '@/types/api'

export const authApi = {
  getAuthSession(): Promise<AuthSessionStatus> {
    return openapiRequest('get', '/api/v1/auth/session')
  },

  loginWithToken(token: TokenLoginRequest['token']): Promise<AuthSessionStatus> {
    return openapiRequest('post', '/api/v1/auth/session/login', {
      body: { token },
    })
  },

  logoutSession(): Promise<Ack> {
    return openapiRequest('post', '/api/v1/auth/session/logout')
  },

  getPasskeyLoginOptions(): Promise<WebAuthnOptionsJson> {
    return openapiRequest('post', '/api/v1/auth/passkey/login/options')
  },

  verifyPasskeyLogin(
    credential: PasskeyLoginVerifyRequest['credential'],
  ): Promise<AuthSessionStatus> {
    return openapiRequest('post', '/api/v1/auth/passkey/login/verify', {
      body: { credential },
    })
  },

  getPasskeyRegisterOptions(): Promise<WebAuthnOptionsJson> {
    return openapiRequest('post', '/api/v1/auth/passkey/register/options')
  },

  verifyPasskeyRegister(
    credential: PasskeyRegisterVerifyRequest['credential'],
    label: PasskeyRegisterVerifyRequest['label'],
  ): Promise<PasskeySummary> {
    return openapiRequest('post', '/api/v1/auth/passkey/register/verify', {
      body: { credential, label },
    })
  },

  getPasskeys(): Promise<PasskeyList> {
    return openapiRequest('get', '/api/v1/auth/passkeys')
  },

  deletePasskey(id: string): Promise<Ack> {
    return openapiRequest('delete', '/api/v1/auth/passkeys/{id}', {
      params: { id },
    })
  },

  getHealth(): Promise<Health> {
    return openapiRequest('get', '/api/v1/system/health')
  },

  getDashboard(): Promise<Dashboard> {
    return openapiRequest('get', '/api/v1/dashboard')
  },

  getAccounts(limit = 20, offset = 0): Promise<Page<Account>> {
    return openapiRequest('get', '/api/v1/accounts', { query: { limit, offset } })
  },

  startGoogleOAuth(): Promise<OAuthStartResponse> {
    return openapiRequest('post', '/api/v1/auth/google/start')
  },

  completeGoogleOAuth(body: OAuthExchangeRequest): Promise<Account> {
    return openapiRequest('post', '/api/v1/auth/google/complete', { body })
  },

  logoutAccount(id: string): Promise<Ack> {
    return openapiRequest('post', '/api/v1/accounts/{id}/logout', {
      params: { id },
    })
  },

  getGpus(accountId?: string): Promise<Page<Hardware>> {
    return openapiRequest('get', '/api/v1/gpus', {
      query: { account_id: accountId },
    })
  },

  async getPluginSchemas(params?: PluginSchemasParams): Promise<Page<PluginSchema>> {
    const page = await openapiRequest('get', '/api/v1/plugins/schemas', {
      query: {
        kind: params?.kind,
        limit: params?.limit,
        offset: params?.offset,
      },
    })
    return page as Page<PluginSchema>
  },
}
