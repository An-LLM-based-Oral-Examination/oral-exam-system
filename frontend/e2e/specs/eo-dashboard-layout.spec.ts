import { expect, test } from '../fixtures/test'

for (const width of [375, 390, 1280]) {
  test(`EO dashboard keeps shortcuts inside viewport at ${width}px`, async ({ page, authSession }) => {
    await page.setViewportSize({ width, height: 900 })
    await authSession.seedSession('ExaminationOfficer')
    await page.goto('/examination-officer/dashboard')
    const shortcuts = page.getByRole('region', { name: 'Lối tắt nghiệp vụ' })
    await expect(shortcuts).toBeVisible()
    await expect.poll(() => shortcuts.evaluate((root) => {
      const limit = document.documentElement.clientWidth
      return [...root.querySelectorAll('a')].map((link) => link.getBoundingClientRect())
        .filter((rect) => rect.right > limit || rect.left < 0).length
    })).toBe(0)
    await expect.poll(() => page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )).toBeLessThanOrEqual(1)
  })
}
