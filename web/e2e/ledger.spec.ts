import { expect, test } from '@playwright/test';

const PASSWORD = process.env.E2E_PASSWORD || 'e2e-test-pass';

async function unlock(page: import('@playwright/test').Page) {
  await page.goto('/');
  const pwd = page.getByLabel('管理员密码');
  await expect(pwd).toBeVisible();
  await pwd.fill(PASSWORD);
  await page.getByRole('button', { name: '解锁', exact: true }).click();
  await expect(page.getByRole('heading', { name: '账目流水' })).toBeVisible();
}

test('mobile-only layout, .ui-design v3.3.0 mono metrics, and core ledger CRUD flow', async ({ page }) => {
  const runtimeErrors: string[] = [];
  page.on('pageerror', (err) => runtimeErrors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') runtimeErrors.push(`console.error: ${msg.text()}`);
  });

  await unlock(page);

  // Verify zero horizontal overflow across narrow mobile, standard mobile, and wide Web (centered mobile frame)
  for (const vp of [
    { width: 320, height: 640 },
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(vp);
    const metrics = await page.evaluate(() => {
      const frame = document.querySelector('[data-testid="mobile-app-frame"]');
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        frameWidth: frame ? Math.round(frame.getBoundingClientRect().width) : 0,
        theme: document.documentElement.dataset.theme,
        kbdCount: document.querySelectorAll('kbd').length,
      };
    });
    expect(metrics.overflow, `horizontal overflow at ${vp.width}px`).toBe(false);
    expect(metrics.frameWidth).toBeLessThanOrEqual(430);
    expect(metrics.theme).toBe('mono');
    expect(metrics.kbdCount).toBe(0);
  }

  await page.setViewportSize({ width: 390, height: 844 });

  // Navigate across all 5 mobile dock tabs
  for (const label of ['统计', '订阅', '资产', '设置', '流水']) {
    await page.getByRole('button', { name: label, exact: true }).click();
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(hasOverflow, `overflow on tab ${label}`).toBe(false);
  }

  // Verify version string in Settings
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect(page.getByText(/版本 v[\w.-]+/)).toBeVisible();
  await page.getByRole('button', { name: '流水', exact: true }).click();

  // Full CRUD roundtrip via mobile FAB -> RecordSheet -> search -> detail sheet -> delete
  await page.getByRole('button', { name: '记一笔' }).click();
  const sheet = page.getByTestId('record-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('金额').fill('88.80');
  await sheet.getByLabel('用途说明').fill('E2E验收午餐');
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(sheet).toBeHidden();

  const search = page.getByLabel('搜索账单');
  await search.fill('E2E验收午餐');
  await expect(page.getByText('搜索「E2E验收午餐」')).toBeVisible();
  const row = page.locator('button.list-row', { hasText: 'E2E验收午餐' }).first();
  await expect(row).toBeVisible();

  await row.click();
  const detail = page.getByTestId('tx-detail-sheet');
  await expect(detail).toBeVisible();
  await detail.getByRole('button', { name: '删除' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '删除', exact: true }).click();
  await expect(page.getByText('没有匹配的账单')).toBeVisible();
  await page.getByRole('button', { name: '清空搜索' }).click();

  expect(runtimeErrors, runtimeErrors.join('\n')).toEqual([]);
});
