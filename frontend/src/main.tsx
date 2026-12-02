import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/600.css'
import './index.css'

import App from './App.tsx'
import { AuthProvider } from '@/components/Auth'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { ApiError, HOSTED_API } from '@/lib/http'

// A sleeping hosted API answers with timeouts or gateway errors until it has started.
const WAKING_STATUSES = new Set([0, 502, 503, 504])

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      // Retry once for network and server failures; a 4xx answer will not change on retry.
      // The hosted build keeps retrying while the API wakes up.
      retry: (attempt, error) => {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false
        const waking = !(error instanceof ApiError) || WAKING_STATUSES.has(error.status)
        return attempt < (HOSTED_API && waking ? 4 : 1)
      },
    },
    mutations: { retry: false },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ErrorBoundary fullPage>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ErrorBoundary>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
