import { act, cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppLayout } from '@/components/layout/AppLayout'
import { CourseQuestionTypesPanel } from '@/components/official-exams/CourseQuestionTypesPanel'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      id: 'student-w3',
      role: 'Student',
      roles: ['Student'],
      fullName: 'Sinh viên Wave 3',
      email: 'sv.w3@fpt.edu.vn',
      mustChangePassword: false,
    },
    isAuthenticated: true,
    isLoading: false,
    hasRole: (roles: string[]) => roles.includes('Student'),
    logout: vi.fn(),
  }),
}))

vi.mock('@/hooks/useStudentNotifications', () => ({
  useStudentNotifications: () => ({
    items: [],
    notifications: [],
    unreadCount: 0,
    isLoading: false,
    error: null,
    refresh: vi.fn(),
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
  }),
}))

vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}))

const originalMatchMedia = window.matchMedia
const originalInnerWidth = window.innerWidth

function createViewportController(initialWidth: number) {
  let currentWidth = initialWidth
  const listeners = new Set<(event: MediaQueryListEvent) => void>()

  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: currentWidth,
  })

  window.matchMedia = vi.fn((query: string): MediaQueryList => {
    const isDesktopQuery = query.includes('768px')
    return {
      get matches() {
        return isDesktopQuery ? currentWidth >= 768 : false
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
        if (typeof cb === 'function') listeners.add(cb as (event: MediaQueryListEvent) => void)
      },
      removeEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
        if (typeof cb === 'function') listeners.delete(cb as (event: MediaQueryListEvent) => void)
      },
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    } as MediaQueryList
  })

  return {
    resizeTo(width: number) {
      currentWidth = width
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: width,
      })
      const event = {
        matches: width >= 768,
        media: '(min-width: 768px)',
      } as MediaQueryListEvent
      listeners.forEach((listener) => listener(event))
      window.dispatchEvent(new Event('resize'))
    },
  }
}

afterEach(() => {
  cleanup()
  window.matchMedia = originalMatchMedia
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: originalInnerWidth,
  })
  vi.restoreAllMocks()
})

describe('Wave 3 UI/UX regressions', () => {
  it('snaps AppLayout content wrapper to pl-0 immediately on live desktop->mobile resize and keeps compact mobile header', () => {
    const viewport = createViewportController(1280)

    const { container } = render(
      <MemoryRouter initialEntries={['/mock-exam']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/mock-exam" element={<div>Nội dung thi thử</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    const contentWrapper = container.querySelector('[data-layout-content]')
    expect(contentWrapper).not.toBeNull()
    expect(contentWrapper?.className).toContain('md:pl-[220px]')

    act(() => {
      viewport.resizeTo(375)
    })

    expect(contentWrapper?.className).toContain('pl-0')
    expect(contentWrapper?.className).not.toContain('md:pl-[220px]')
    expect(contentWrapper?.className).not.toContain('md:transition-[padding]')

    const header = container.querySelector('header')
    expect(header).not.toBeNull()
    const heading = within(header as HTMLElement).getByRole('heading', {
      level: 1,
      name: 'Thi thử tính giờ',
    })
    expect(heading).toHaveClass('truncate')

    const eyebrow = within(header as HTMLElement).getByText('Cổng sinh viên')
    expect(eyebrow).toHaveClass('hidden', 'sm:block')
  })

  it('renders CourseQuestionTypesPanel with fixed desktop layout so Thao tác header and action buttons never clip at 1280px', async () => {
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      {
        id: 'qt-1',
        courseId: 'course-prn231',
        code: 'REST_API',
        name: 'Tình huống thiết kế REST API',
        description: 'Đánh giá tư duy thiết kế endpoint và xử lý lỗi RFC 7807.',
        archetypeCode: 'ORAL_STANDARD',
        displayOrder: 1,
        isActive: true,
        usageCount: 12,
        canDelete: true,
        createdBy: null,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ])

    const { container } = render(
      <CourseQuestionTypesPanel courseId="course-prn231" courseCode="PRN231" />,
    )

    const actionHeader = await screen.findByRole('columnheader', { name: 'Thao tác' })
    expect(actionHeader).toHaveClass('whitespace-nowrap')

    const table = container.querySelector('table')
    expect(table).not.toBeNull()
    expect(table).toHaveClass('table-fixed', 'lg:min-w-0')

    expect(screen.getByRole('button', { name: /^Sửa$/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Tắt$/i })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Xóa loại câu hỏi Tình huống thiết kế REST API' }),
    ).toBeInTheDocument()
  })
})
