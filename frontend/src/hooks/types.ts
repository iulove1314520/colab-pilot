import type { UseMutationOptions } from '@tanstack/react-query'

export interface QueryOverrides {
  enabled?: boolean
  refetchInterval?: number | false
  refetchIntervalInBackground?: boolean
  refetchOnWindowFocus?: boolean | 'always'
  refetchOnMount?: boolean | 'always'
  refetchOnReconnect?: boolean | 'always'
  staleTime?: number
  gcTime?: number
  retry?: boolean | number
  retryOnMount?: boolean
}

export type MutationOverrides<TData, TVariables = void> = Omit<
  UseMutationOptions<TData, Error, TVariables>,
  'mutationFn'
>
