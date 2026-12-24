import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router'
import { AppRoutes } from '../pages/AppRoutes'

/** 今の URL（道と ? のあと）。テストで、どの画面へ移ったかを確かめる */
function LocationProbe() {
  const location = useLocation()
  return <span data-testid="location">{location.pathname + location.search}</span>
}

/** 画面の中のリンクと同じように、別の URL へ移る（ブラウザの戻るなど、画面にない移り方を試すため） */
function NavigateProbe({ onReady }: { onReady: (navigate: NavigateFunction) => void }) {
  onReady(useNavigate())
  return null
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
  let navigate: NavigateFunction | null = null
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
        <LocationProbe />
        <NavigateProbe onReady={(n) => (navigate = n)} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return {
    ...view,
    user,
    queryClient,
    /** URL へ移る。数なら、ブラウザの戻る（-1）・進む（1）と同じ */
    navigate: (to: string | number) =>
      act(() => void (typeof to === 'number' ? navigate?.(to) : navigate?.(to))),
  }
}
