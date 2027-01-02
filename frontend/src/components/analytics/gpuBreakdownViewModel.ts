import { formatCu, formatDurationSeconds, formatNumber } from '@/lib/utils'
import type { Bucket } from '@/types/api'

export interface GpuSummaryMetrics {
  totalMeasuredCu: number | null
  hasUnknownCosts: boolean
  totalRuntimeHours: number | null
  totalRequests: number
  totalSuccesses: number
  overallSuccessRate: number | null
  weightedAvgWait: number | null
}

export interface GpuBreakdownRowViewModel {
  key: string
  gpuLabel: string
  share: number | null
  shareLabel: string
  measuredCuLabel: string
  successRateLabel: string
  averageWaitLabel: string
  runtimeLabel: string
  requests: number
}

export function summarizeGpuBuckets(gpuBuckets: Bucket[]): GpuSummaryMetrics {
  // Per docs/frontend-integration.md: NEVER sum unknown (null) costs as zero
  const knownCuBuckets = gpuBuckets.filter((b) => b.measured_cu !== null)
  const totalMeasuredCu =
    knownCuBuckets.length > 0
      ? knownCuBuckets.reduce((acc, b) => acc + (b.measured_cu ?? 0), 0)
      : null
  const hasUnknownCosts = gpuBuckets.some((b) => b.measured_cu === null)

  const runtimeBuckets = gpuBuckets.filter((b) => b.runtime_seconds !== null)
  const totalRuntimeHours =
    runtimeBuckets.length > 0
      ? runtimeBuckets.reduce((acc, b) => acc + (b.runtime_seconds ?? 0), 0) / 3600
      : null
  const totalRequests = gpuBuckets.reduce((acc, b) => acc + b.requests, 0)
  const totalSuccesses = gpuBuckets.reduce((acc, b) => acc + b.successes, 0)
  const overallSuccessRate = totalRequests > 0 ? (totalSuccesses / totalRequests) * 100 : null

  const waitBuckets = gpuBuckets.filter(
    (b) => b.average_wait_seconds !== null && b.successes > 0,
  )
  const weightedAvgWait =
    waitBuckets.length > 0
      ? waitBuckets.reduce(
          (acc, b) => acc + (b.average_wait_seconds ?? 0) * b.successes,
          0,
        ) / waitBuckets.reduce((acc, b) => acc + b.successes, 0)
      : null

  return {
    totalMeasuredCu,
    hasUnknownCosts,
    totalRuntimeHours,
    totalRequests,
    totalSuccesses,
    overallSuccessRate,
    weightedAvgWait,
  }
}

export function mapGpuBreakdownRow(
  row: Bucket,
  totalMeasuredCu: number | null,
): GpuBreakdownRowViewModel {
  const share =
    totalMeasuredCu && row.measured_cu !== null ? (row.measured_cu / totalMeasuredCu) * 100 : null

  return {
    key: row.key,
    gpuLabel: `NVIDIA ${row.key}`,
    share,
    shareLabel: share !== null ? `${formatNumber(share, 1)}%` : '不可用',
    measuredCuLabel: row.measured_cu !== null ? formatCu(row.measured_cu) : '不可用',
    successRateLabel:
      row.success_ratio !== null ? `${formatNumber(row.success_ratio * 100, 1)}%` : '--',
    averageWaitLabel:
      row.average_wait_seconds !== null ? formatDurationSeconds(row.average_wait_seconds) : '--',
    runtimeLabel:
      row.runtime_seconds !== null ? `${formatNumber(row.runtime_seconds / 3600, 1)} h` : '不可用',
    requests: row.requests,
  }
}
