import {
  useMutation,
  useQueryClient,
  type MutationFunction,
  type QueryClient,
} from '@tanstack/react-query'
import type { MutationOverrides } from './types'

export function useInvalidatingMutation<TData, TVariables = void>(
  mutationFn: MutationFunction<TData, TVariables>,
  syncCache: (queryClient: QueryClient, data: TData) => void | Promise<void>,
  options?: MutationOverrides<TData, TVariables>,
) {
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation<TData, Error, TVariables>({
    ...rest,
    mutationFn,
    onSuccess: (data, ...restArgs) => {
      void syncCache(queryClient, data)
      onSuccess?.(data, ...restArgs)
    },
  })
}
