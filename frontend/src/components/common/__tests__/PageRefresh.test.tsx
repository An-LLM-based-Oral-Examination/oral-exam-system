import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PageRefreshAction, PageRefreshProvider } from '../PageRefresh'
import { ErrorState } from '../ErrorState'
import { toast } from '../toastStore'

it('groups failed sections into one header action and removes it after recovery', async () => {
  const notify = vi.spyOn(toast, 'error')
  const load = vi.fn()
  const other = vi.fn()
  const view = (failed: boolean) => (
    <PageRefreshProvider>
      <header><PageRefreshAction /></header>
      {failed && <>
        <section><ErrorState title="Internal error" onRetry={load} /></section>
        <section><ErrorState onRetry={load} /></section>
        <section><ErrorState onRetry={other} /></section>
      </>}
    </PageRefreshProvider>
  )
  const { rerender } = render(view(false))
  expect(screen.queryByRole('button')).toBeNull()
  rerender(view(true))
  const refresh = await screen.findByRole('button', { name: 'Làm mới' })
  expect(refresh.closest('header')).not.toBeNull()
  expect(screen.getAllByRole('button')).toHaveLength(1)
  expect(screen.getAllByText('Chưa thể hiển thị dữ liệu')).toHaveLength(3)
  expect(screen.queryByText('Internal error')).toBeNull()
  expect(notify).toHaveBeenCalledTimes(1)
  fireEvent.click(refresh)
  expect(load).toHaveBeenCalledTimes(1)
  expect(other).toHaveBeenCalledTimes(1)
  rerender(view(false))
  await waitFor(() => expect(screen.queryByRole('button')).toBeNull())
  notify.mockRestore()
})
