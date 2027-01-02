import {
  useQuery,
  type QueryKey,
  type UseQueryOptions,
} from '@tanstack/react-query'
import {
  resolveConditionalRefetchInterval,
  useWsAwareRefetchInterval,
  type RefetchWhen,
} from './polling'
import type { QueryOverrides } from './types'

export type WsAwareQueryOverrides<TData> = QueryOverrides & {
  refetchWhen?: RefetchWhen<TData>
}

export function useWsAwareQuery<
  TQueryFnData,
  TError = Error,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  baseOptions: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
  fallbackIntervalMs: number,
  options?: WsAwareQueryOverrides<TQueryFnData>,
) {
  const { refetchWhen, ...queryOverrides } = options ?? {}
  const baseInterval = useWsAwareRefetchInterval(
    fallbackIntervalMs,
    queryOverrides.refetchInterval,
  )
  return useQuery({
    ...baseOptions,
    ...queryOverrides,
    refetchInterval: resolveConditionalRefetchInterval(baseInterval, refetchWhen),
  })
}
