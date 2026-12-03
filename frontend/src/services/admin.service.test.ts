import { beforeEach, describe, expect, it, vi } from 'vitest'
import apiClient from './api.client'
import { adminService } from './admin.service'

describe('adminService M2 contracts', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('fetches runtime diagnostics from /admin/diagnostics/runtime', async () => {
    const payload = {
      timestamp: '2026-11-18T12:00:00Z',
      uptime: '0.02:15:30',
      boundedChannels: { gradingQueue: { count: 12, capacity: 1000 } },
      deadLetterQueue: {
        totalPending: 3,
        byFlowType: { practice: 2, mockExam: 1, inClassExam: 0 },
      },
      abuseMetrics: { requests: 100, rejected: 2, loginLockouts: 0 },
      performance: {
        totalRequests: 100,
        serverErrors5xx: 0,
        serverErrorRatePercent: 0,
        averageLatencyMs: 18.4,
        p95LatencyMs: 42.1,
      },
      system: { workingSetMb: 128.5, gcTotalMemoryMb: 42.3, threadCount: 16 },
    }
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: payload } as never)

    await expect(adminService.getRuntimeDiagnostics()).resolves.toEqual(payload)
    expect(get).toHaveBeenCalledWith('/admin/diagnostics/runtime')
  })

  it('fetches academic programs and assigns department head', async () => {
    const programs = [
      {
        id: 'prog-1',
        code: 'SE',
        name: 'Software Engineering',
        departmentHeadUserId: 'dh-1',
        departmentHeadName: 'Trưởng BM SE',
        isActive: true,
        coursesCount: 14,
      },
    ]
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: programs } as never)
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: programs[0] } as never)
    const put = vi.spyOn(apiClient, 'put').mockResolvedValue({ data: programs[0] } as never)

    await expect(adminService.getAcademicPrograms(true)).resolves.toEqual(programs)
    expect(get).toHaveBeenCalledWith('/academic-programs', { params: { isActive: true } })

    await expect(
      adminService.createAcademicProgram({
        code: 'ENT',
        name: 'Bộ môn Tiếng Anh (ENT)',
        departmentHeadUserId: 'dh-1',
        isActive: true,
      }),
    ).resolves.toEqual(programs[0])
    expect(post).toHaveBeenCalledWith('/academic-programs', {
      code: 'ENT',
      name: 'Bộ môn Tiếng Anh (ENT)',
      departmentHeadUserId: 'dh-1',
      isActive: true,
    })

    await expect(
      adminService.updateAcademicProgram('prog-1', {
        code: 'SE',
        name: 'Kỹ thuật phần mềm',
        departmentHeadUserId: 'dh-1',
        isActive: true,
      }),
    ).resolves.toEqual(programs[0])
    expect(put).toHaveBeenCalledWith('/academic-programs/prog-1', {
      code: 'SE',
      name: 'Kỹ thuật phần mềm',
      departmentHeadUserId: 'dh-1',
      isActive: true,
    })

    await expect(adminService.assignProgramDepartmentHead('prog-1', 'dh-1')).resolves.toEqual(
      programs[0],
    )
    expect(put).toHaveBeenCalledWith('/academic-programs/prog-1/department-head', {
      departmentHeadUserId: 'dh-1',
    })
  })

  it('creates user with optional username and updates user profile via PUT /admin/users/{id}', async () => {
    const userItem = {
      id: 'user-1',
      email: 'lec01@fpt.edu.vn',
      fullName: 'Giảng Viên 01',
      studentCode: null,
      username: 'lec.01',
      role: 'lecturer',
      isActive: true,
      mustChangePassword: true,
      createdAt: '2026-11-19T00:00:00Z',
      updatedAt: '2026-11-19T00:00:00Z',
    }
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: userItem } as never)
    const put = vi.spyOn(apiClient, 'put').mockResolvedValue({ data: userItem } as never)

    await expect(
      adminService.createUser({
        email: 'lec01@fpt.edu.vn',
        fullName: 'Giảng Viên 01',
        password: 'Temp#2026',
        role: 'lecturer',
        username: 'lec.01',
      }),
    ).resolves.toEqual(userItem)
    expect(post).toHaveBeenCalledWith('/admin/users', {
      email: 'lec01@fpt.edu.vn',
      fullName: 'Giảng Viên 01',
      password: 'Temp#2026',
      role: 'lecturer',
      username: 'lec.01',
    })

    await expect(
      adminService.updateUser('user-1', {
        email: 'lec01@fpt.edu.vn',
        fullName: 'Giảng Viên 01',
        username: 'lec.01',
        studentCode: null,
      }),
    ).resolves.toEqual(userItem)
    expect(put).toHaveBeenCalledWith('/admin/users/user-1', {
      email: 'lec01@fpt.edu.vn',
      fullName: 'Giảng Viên 01',
      username: 'lec.01',
      studentCode: null,
    })
  })

  it('Wave 1A: uses 120s timeout for bulk user imports, encodes config keys, and forwards AbortSignal', async () => {
    const file = new File(['email,fullName,role\na@fpt.edu.vn,A,student'], 'users.csv', {
      type: 'text/csv',
    })
    const signal = new AbortController().signal
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} } as never)
    const put = vi.spyOn(apiClient, 'put').mockResolvedValue({ data: { key: 'a/b', value: '5' } } as never)
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { items: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 1 } } as never)

    await adminService.previewUsersImport(file)
    await adminService.commitUsersImport(file)
    await adminService.updateSystemConfig('practice/max', { value: '5' })
    await adminService.getUsers({ page: 1, pageSize: 20 }, signal)

    expect(post).toHaveBeenNthCalledWith(
      1,
      '/admin/users/import/preview',
      expect.any(FormData),
      expect.objectContaining({ timeout: 120_000 }),
    )
    expect(post).toHaveBeenNthCalledWith(
      2,
      '/admin/users/import/commit',
      expect.any(FormData),
      expect.objectContaining({ timeout: 120_000 }),
    )
    expect(put).toHaveBeenCalledWith('/admin/system-configs/practice%2Fmax', { value: '5' })
    expect(get).toHaveBeenCalledWith('/admin/users', {
      params: { page: 1, pageSize: 20 },
      signal,
    })
  })
})
