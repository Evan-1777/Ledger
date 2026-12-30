import { expect, test } from '@playwright/test';

const PASSWORD = process.env.E2E_PASSWORD || 'e2e-test-pass';

async function unlock(page: import('@playwright/test').Page) {
  await page.goto('/');
  const pwd = page.getByLabel('管理员密码');
  await expect(pwd).toBeVisible();
  await pwd.fill(PASSWORD);
  await page.getByRole('button', { name: '解锁', exact: true }).click();
  await expect(page.getByRole('heading', { name: '流水' })).toBeAttached();
}

test('mobile-only layout, .ui-design v3.3.1 mono metrics, independent Settings, and core ledger CRUD flow', async ({ page }) => {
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

  // Navigate across 4 primary bottom dock tabs
  for (const label of ['统计', '订阅', '资产', '流水']) {
    await page.getByRole('button', { name: label, exact: true }).click();
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(hasOverflow, `overflow on tab ${label}`).toBe(false);
  }

  // Open independent Settings from topbar gear button & return
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect(page.getByRole('heading', { name: '设置' })).toBeVisible();
  await expect(page.getByText(/版本 v[\w.-]+/)).toBeVisible();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await expect(page.getByTestId('settings-page-host')).toBeHidden();

  // Full CRUD roundtrip via central dock '+' -> RecordSheet -> global search -> detail sheet -> delete
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '记一笔', exact: true }).click();
  const sheet = page.getByTestId('record-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('金额', { exact: true }).fill('88.80');
  await sheet.getByLabel('用途说明', { exact: true }).fill('E2E验收午餐');
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(sheet).toBeHidden();

  await page.getByRole('button', { name: '搜索', exact: true }).click();
  const search = page.getByLabel('搜索账单', { exact: true });
  await search.fill('E2E验收午餐');
  await expect(page.getByText(/全部时间搜索「E2E验收午餐」/)).toBeVisible();
  const row = page.locator('button.ld-row', { hasText: 'E2E验收午餐' }).first();
  await expect(row).toBeVisible();

  await row.click();
  const detail = page.getByTestId('tx-detail-sheet');
  await expect(detail).toBeVisible();
  await detail.getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '删除', exact: true }).click();
  await expect(page.getByText('没有符合条件的流水')).toBeVisible();
  await page.getByRole('button', { name: '退出搜索', exact: true }).click();

  expect(runtimeErrors, runtimeErrors.join('\n')).toEqual([]);
});
