import { expect, test } from '../fixtures/test'

for (const width of [375, 390, 1280]) {
  test(`EO dashboard stays inside viewport at ${width}px`, async ({ page, authSession }) => {
    await page.setViewportSize({ width, height: 900 })
    await authSession.seedSession('ExaminationOfficer')
    await page.goto('/examination-officer/dashboard')
    await expect(page.getByRole('heading', { name: /Xin chào,/ })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Tổng quan Khảo thí' })).toBeVisible()
    await expect.poll(() => page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )).toBeLessThanOrEqual(1)
  })
}
