import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ErrorBoundary, RootErrorFallback } from '@/components/ui/ErrorBoundary'
import { App } from './App'
import './index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fallback={({ error }) => <RootErrorFallback error={error} />}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
