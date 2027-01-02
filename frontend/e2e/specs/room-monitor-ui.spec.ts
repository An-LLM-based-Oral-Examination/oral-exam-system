import { expect, test } from '../fixtures/test'
import { E2E_IDS, makeUuid } from '../helpers/mock-data'

const shiftId = makeUuid('0f04', 22)
const sessionId = makeUuid('0f04', 21)
const api = '/api/v1/official-exams'
const monitor = '/examination-officer/monitor'

for (const role of ['ExaminationOfficer', 'Proctor'] as const) {
  test(`Room monitor · ${role} · seat details and narrow screens`, async ({
    page,
    apiMocks,
    authSession,
  }) => {
    const failures: string[] = []
    await page.routeWebSocket('**/hubs/anti-cheat*', (socket) => {
      socket.onMessage((message) => {
        for (const frame of message.toString().split('\x1e').filter(Boolean)) {
          const request = JSON.parse(frame)
          if (request.protocol) socket.send('{}\x1e')
          if (request.invocationId)
            socket.send(
              JSON.stringify({ type: 3, invocationId: request.invocationId, result: null }) +
                '\x1e',
            )
        }
      })
    })
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().includes('same key'))
        failures.push(message.text())
    })
    page.on('pageerror', (error) => failures.push(error.message))
    page.on('response', (response) => {
      if (response.url().includes('/api/v1/') && response.status() >= 400)
        failures.push(response.status() + ' ' + new URL(response.url()).pathname)
    })
    await authSession.seedSession(role)
    const startTime = new Date(Date.now() - 180000).toISOString()
    const endTime = new Date(Date.now() + 3000000).toISOString()
    const shift = {
      id: shiftId,
      sessionId,
      shiftName: 'PEN401 · Thi cuối kỳ',
      roomLab: 'LAB 208',
      status: 'in_progress',
      startTime,
      endTime,
      maxSeats: 24,
      assignedTicketsCount: 24,
      proctorUserId: E2E_IDS.users.Proctor,
      examinerUserId: E2E_IDS.users.Instructor,
      isExamPublished: true,
    }
    const seats = Array.from({ length: 24 }, (_, index) => ({
      ticketId: makeUuid('0f04', 100 + index),
      studentId: makeUuid('0f04', 200 + index),
      studentCode: 'SE1800' + String(index + 1).padStart(2, '0'),
      seatNumber: index + 1,
      isOccupied: true,
      fullName: [
        'Nguyễn Bảo Bình',
        'Phan Thanh An',
        'Trần Thị Minh Anh',
        'Lê Hoàng Nam',
        'Đào Tú Uyên',
      ][index % 5],
      checkedInAt: index < 19 ? startTime : null,
      examStartedAt: index > 0 && index < 15 ? startTime : null,
      isCheckedIn: index < 19,
      isSuspended: false,
      status: index < 19 ? 'IN_PROGRESS' : 'SCHEDULED',
      deviceId: index < 19 ? 'LAB208-PC' + index : null,
      examSetId: makeUuid('0f04', 11),
      violationCount: 0,
    }))
    const request = {
      ...seats[0],
      ...shift,
      id: makeUuid('0f04', 301),
      shiftId,
      shiftStatus: shift.status,
      courseCode: 'PEN401',
      sessionTitle: 'Thi cuối kỳ',
      queuedAt: startTime,
      detectedAt: startTime,
      reportedAt: startTime,
      history: [{
        actorId: E2E_IDS.users.Proctor,
        at: startTime,
        reason: 'Mất kết nối tại phòng thi.',
        action: 'FORWARD',
      }],
      status: 'FORWARDED',
      bucket: 'pending',
      kind: 'SESSION_INTERRUPTED',
      reason: 'Mất kết nối tại phòng thi.',
    }
    await apiMocks.mockJson('GET', api + '/sessions*', 200, [
      { id: sessionId, courseCode: 'PEN401', title: 'Thi cuối kỳ' },
    ])
    await apiMocks.mockJson('GET', api + '/shifts*', 200, [shift])
    await apiMocks.mockJson('GET', '/api/v1/semesters*', 200, [])
    await apiMocks.mockJson('GET', api + '/recovery/incidents?*', 200, [request])
    await apiMocks.mockJson('GET', api + '/recovery/incidents/summary', 200, [request])
    await apiMocks.mockJson('GET', api + '/recovery/incidents/room/' + shiftId, 200, [])
    await apiMocks.mockJson('GET', '/api/v1/proctor/shifts/' + shiftId + '/attendance', 200, {
      ...shift,
      shiftId,
      shiftStatus: shift.status,
      totalSeats: 24,
      checkedInCount: 19,
      inProgressCount: 14,
      submittedCount: 0,
      suspendedCount: 0,
      seats,
    })
    const base = api + '/shifts/' + shiftId
    await apiMocks.mockJson('GET', base + '/anti-cheat/logs*', 200, [])
    await apiMocks.mockJson('GET', base + '/recovery', 200, seats.map(seat => ({
      ticketId: seat.ticketId, studentId: seat.studentId, status: seat.status, seatNumber: seat.seatNumber,
      pendingCount: 0, incidents: seat.seatNumber === 1 ? [request] : [], lastSyncAt: null,
    })))
    await apiMocks.mockJson('GET', base + '/kiosk-environment-policy', 200, { shiftId })
    await apiMocks.mockJson('GET', base + '/overview', 200, {
      ...shift,
      shiftId,
      summary: {},
      students: seats,
      auditLogs: [],
    })
    const checkWidth = async () =>
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      ).toBeTruthy()
    await page.setViewportSize({ width: 1366, height: 768 })
    const officer = role === 'ExaminationOfficer'
    await page.goto(officer ? monitor : '/proctor', { waitUntil: 'domcontentloaded' })
    await page
      .getByRole('link', { name: /Vào phòng/ })
      .first()
      .click()
    const grid = page.getByRole('group', { name: 'Sơ đồ ghế' })
    await expect(grid.getByRole('button')).toHaveCount(24)
    await expect(page.getByRole('button', { name: 'Đang thi 14' })).toBeVisible()
    await grid.getByRole('button', { name: /#02/ }).click()
    await expect(page.getByRole('complementary', { name: /Chi tiết/ })).toContainText('SE180002')
    await checkWidth()
    if (officer) {
      const device = page.locator('summary').filter({ hasText: 'Thiết bị' })
      await device.click()
      await expect(page.getByRole('button', { name: 'Đổi máy thi' })).toBeVisible()
      await device.press('Enter')
      await expect(page.getByRole('button', { name: 'Đổi máy thi' })).toBeHidden()
    }
    const search = page.getByRole('searchbox', { name: /Tìm ghế/ })
    await search.fill('SE180020')
    await expect(page.getByRole('complementary', { name: /Chi tiết/ })).toContainText('SE180020')
    await search.fill('zzzzz')
    await expect(page.getByText('Không tìm thấy ghế phù hợp')).toBeVisible()
    await expect(page.getByRole('complementary', { name: /Chi tiết/ })).not.toContainText('SE180020')
    await page.getByRole('button', { name: 'Xóa lọc' }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    await grid.getByRole('button', { name: /#03/ }).click()
    await expect(page.getByRole('heading', { name: 'Trần Thị Minh Anh' })).toBeInViewport()
    await checkWidth()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    if (officer) {
      await page.getByRole('button', { name: 'Sơ đồ ghế' }).click()
      await expect(grid.getByRole('button', { name: /#03/ })).toBeFocused()
      await page.goto(monitor + '?tab=incidents', { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('button', { name: 'Xem sự cố SE180001' })).toBeVisible()
      const field = page.getByRole('searchbox', { name: 'Tìm sự cố' })
      await expect(field).toBeVisible()
      const box = await field.boundingBox()
      const icon = await field.locator('..').locator('svg').boundingBox()
      expect(icon!.x).toBeGreaterThan(box!.x)
      expect(icon!.y).toBeGreaterThan(box!.y)
      expect(icon!.y + icon!.height).toBeLessThan(box!.y + box!.height)
      const toggle = page.getByRole('button', { name: 'Bộ lọc' })
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await checkWidth()
    } else {
      await expect(page.getByRole('button', { name: 'Đổi máy thi' })).toHaveCount(0)
    }
    expect(failures).toEqual([])
  })
}
