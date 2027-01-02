import { ApiError, openapiRequest } from './client'
import type {
  Ack,
  DeployRequest,
  Deployment,
  DeploymentPlan,
  Log,
  Page,
  RedeployRequest,
  Template,
  TemplateInput,
} from '@/types/api'

export const deployApi = {
  getTemplates(limit = 50, offset = 0): Promise<Page<Template>> {
    return openapiRequest('get', '/api/v1/templates', { query: { limit, offset } })
  },

  createTemplate(body: TemplateInput): Promise<Template> {
    return openapiRequest('post', '/api/v1/templates', { body })
  },

  updateTemplate(id: string, body: TemplateInput): Promise<Template> {
    return openapiRequest('put', '/api/v1/templates/{id}', {
      params: { id },
      body,
    })
  },

  deleteTemplate(id: string): Promise<Ack> {
    return openapiRequest('delete', '/api/v1/templates/{id}', {
      params: { id },
    })
  },

  copyTemplate(id: string): Promise<Template> {
    return openapiRequest('post', '/api/v1/templates/{id}/copy', {
      params: { id },
    })
  },

  setDefaultTemplate(id: string): Promise<Template> {
    return openapiRequest('post', '/api/v1/templates/{id}/default', {
      params: { id },
    })
  },

  exportTemplate(id: string): Promise<TemplateInput> {
    return openapiRequest('get', '/api/v1/templates/{id}/export', {
      params: { id },
    })
  },

  importTemplate(body: TemplateInput): Promise<Template> {
    return openapiRequest('post', '/api/v1/templates/import', { body })
  },

  getTemplatePlan(id: string): Promise<DeploymentPlan> {
    return openapiRequest('get', '/api/v1/templates/{id}/plan', {
      params: { id },
    })
  },

  getDeployments(limit = 20, offset = 0): Promise<Page<Deployment>> {
    return openapiRequest('get', '/api/v1/deployments', { query: { limit, offset } })
  },

  async getLastDeployment(): Promise<Deployment | null> {
    try {
      return await openapiRequest('get', '/api/v1/deployments/last')
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return null
      }
      throw err
    }
  },

  getDeploymentLogs(id: string, limit = 100): Promise<Page<Log>> {
    return openapiRequest('get', '/api/v1/deployments/{id}/logs', {
      params: { id },
      query: { limit },
    })
  },

  createDeployment(body: DeployRequest): Promise<Deployment> {
    return openapiRequest('post', '/api/v1/deployments', { body })
  },

  redeploy(id: string, body?: RedeployRequest): Promise<Deployment> {
    return openapiRequest('post', '/api/v1/deployments/{id}/redeploy', {
      params: { id },
      body,
    })
  },

  /**
   * Explicitly triggered ONLY by operator action. No request body; requires Idempotency-Key.
   */
  cancelDeployment(id: string, idempotencyKey?: string): Promise<Deployment> {
    return openapiRequest('post', '/api/v1/deployments/{id}/cancel', {
      params: { id },
      idempotencyKey,
    })
  },
}
