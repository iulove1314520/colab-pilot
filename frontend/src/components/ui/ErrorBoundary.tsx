import * as React from 'react'
import { ErrorState } from './StateViews'

export interface ErrorBoundaryFallbackProps {
  error: Error
  reset: () => void
}

export interface ErrorBoundaryProps {
  children: React.ReactNode
  resetKeys?: ReadonlyArray<unknown>
  onReset?: () => void
  onError?: (error: Error, info: React.ErrorInfo) => void
  title?: string
  fallback?: React.ReactNode | ((props: ErrorBoundaryFallbackProps) => React.ReactNode)
}

interface ErrorBoundaryState {
  error: Error | null
}

function haveResetKeysChanged(
  prevKeys: ReadonlyArray<unknown> | undefined,
  nextKeys: ReadonlyArray<unknown> | undefined,
): boolean {
  if (prevKeys === nextKeys) return false
  if (!prevKeys || !nextKeys || prevKeys.length !== nextKeys.length) return true
  return prevKeys.some((key, index) => !Object.is(key, nextKeys[index]))
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.props.onError?.(error, info)
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && haveResetKeysChanged(prevProps.resetKeys, this.props.resetKeys)) {
      this.reset()
    }
  }

  reset = (): void => {
    this.props.onReset?.()
    this.setState({ error: null })
  }

  render(): React.ReactNode {
    const { error } = this.state
    if (!error) {
      return this.props.children
    }

    const { fallback, title } = this.props
    if (typeof fallback === 'function') {
      return fallback({ error, reset: this.reset })
    }
    if (fallback !== undefined) {
      return fallback
    }

    return (
      <ErrorState
        title={title ?? '页面渲染异常'}
        message={error.message || '组件渲染过程中发生未预期错误，请重试或切换其他页面。'}
        onRetry={this.reset}
      />
    )
  }
}

export function RootErrorFallback({
  error,
  onReload = () => window.location.reload(),
}: {
  error?: Error
  onReload?: () => void
}) {
  return (
    <div className="flex min-h-dvh w-full items-center justify-center bg-bg-base p-6 text-text-primary">
      <div className="w-full max-w-md">
        <ErrorState
          title="应用发生未预期错误"
          message={error?.message || '应用初始化或渲染过程中发生异常，请重新加载页面。'}
          onRetry={onReload}
        />
      </div>
    </div>
  )
}
