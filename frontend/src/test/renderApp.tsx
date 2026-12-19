import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { AppRoutes } from '../pages/AppRoutes'

/** 今の URL（道と ? のあと）。テストで、どの画面へ移ったかを確かめる */
function LocationProbe() {
  const location = useLocation()
  return <span data-testid="location">{location.pathname + location.search}</span>
}

/** アプリの道（ルート）をまるごと、決めた URL から描く。サーバーは fakeApi で置き換えておく */
export function renderApp(path: string, options: { gcTime?: number } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        ...(options.gcTime === undefined ? {} : { gcTime: options.gcTime }),
      },
      mutations: { retry: false },
    },
  })
  const user = userEvent.setup()
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...view, user, queryClient }
}
