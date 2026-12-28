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

test('full workspace smoke, v2.0.0 mono metrics, and core ledger flow', async ({ page, isMobile }) => {
  const runtimeErrors: string[] = [];
  page.on('pageerror', (err) => runtimeErrors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') runtimeErrors.push(`console.error: ${msg.text()}`);
  });

  await unlock(page);

  // Verify no horizontal overflow on critical breakpoint edges
  for (const width of isMobile ? [390, 320] : [1440, 1280, 1024, 840]) {
    await page.setViewportSize({ width, height: isMobile ? 844 : 800 });
    const ok = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(ok, `horizontal overflow at ${width}px`).toBe(true);
  }
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 800 });

  if (!isMobile) {
    // Verify independent rounded desktop workspace contour (.ui-design v2.0.0 02 §2)
    const workspace = await page.evaluate(() => {
      const el = document.querySelector('.desktop-workspace');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        radius: cs.borderRadius,
        theme: document.documentElement.dataset.theme,
      };
    });
    expect(workspace).toEqual({
      radius: '12px',
      theme: 'mono',
    });

    // Verify zero visible shortcut characters / <kbd> elements
    const kbdCount = await page.locator('kbd').count();
    expect(kbdCount).toBe(0);

    // Verify segmented switcher v2.0.0 geometry (outer 28px, item 24px, radii 8/6px)
    const switcher = await page.evaluate(() => {
      const rail = document.querySelector('[aria-label="账单类型筛选"]');
      const item = rail?.querySelector('[role="tab"]');
      const thumb = rail?.querySelector('.capsule-indicator');
      if (!rail || !item || !thumb) return null;
      const rCs = getComputedStyle(rail);
      const tCs = getComputedStyle(thumb);
      return {
        railHeight: Math.round(rail.getBoundingClientRect().height),
        itemHeight: Math.round(item.getBoundingClientRect().height),
        railRadius: rCs.borderRadius,
        thumbRadius: tCs.borderRadius,
      };
    });
    expect(switcher).toEqual({
      railHeight: 28,
      itemHeight: 24,
      railRadius: '8px',
      thumbRadius: '6px',
    });

    // Verify toolbar search box respects 280px cap
    const searchRect = await page.getByLabel('搜索账单').boundingBox();
    expect(searchRect?.height).toBeCloseTo(28, 0);
    expect((searchRect?.width ?? 999) <= 281).toBe(true);
  }

  // Navigate across core pages and assert zero errors
  for (const label of ['统计', '订阅', '资产', '设置', '流水']) {
    const navButtons = page.getByRole('button', { name: label, exact: true });
    const count = await navButtons.count();
    let clicked = false;
    for (let i = 0; i < count; i++) {
      if (await navButtons.nth(i).isVisible()) {
        await navButtons.nth(i).click();
        clicked = true;
        break;
      }
    }
    expect(clicked).toBe(true);
    const pageOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(pageOverflow).toBe(true);
  }

  // Create a transaction via sidebar / floating primary CTA
  const addButtons = page.getByRole('button', { name: '记一笔' });
  for (let i = 0; i < (await addButtons.count()); i++) {
    if (await addButtons.nth(i).isVisible()) {
      await addButtons.nth(i).click();
      break;
    }
  }
  await expect(page.getByRole('dialog')).toBeVisible();
  if (isMobile) {
    const dialog = page.getByRole('dialog');
    const templateBtn = dialog.getByRole('button', { name: '存为模板' });
    await expect(templateBtn).toBeVisible();
    const hitBox = await templateBtn.evaluate((el) => {
      const btnCs = getComputedStyle(el);
      const afterCs = getComputedStyle(el, '::after');
      const btnRect = el.getBoundingClientRect();
      return {
        position: btnCs.position,
        btnWidth: Math.round(btnRect.width),
        afterWidth: Math.round(parseFloat(afterCs.width)),
        afterHeight: Math.round(parseFloat(afterCs.height)),
      };
    });
    expect(hitBox.position).toBe('relative');
    expect(hitBox.afterWidth).toBeLessThanOrEqual(Math.max(hitBox.btnWidth, 44) + 1);
    expect(hitBox.afterHeight).toBeLessThanOrEqual(45);
    await dialog.getByRole('button', { name: '取消' }).click();
  } else {
    await page.keyboard.press('Escape');
  }
  await expect(page.getByRole('dialog')).toBeHidden();

  if (!isMobile) {
    // Settings version check (injected from repo VERSION)
    await page.getByRole('button', { name: '设置', exact: true }).first().click();
    await page.getByRole('tab', { name: '汇率与偏好' }).click();
    await expect(page.getByText(/版本 v[\w.-]+/)).toBeVisible();
    await page.getByRole('button', { name: '流水' }).first().click();
    await expect(page.getByRole('heading', { name: '账目流水' })).toBeVisible();

    // Real CRUD roundtrip: create -> search -> delete
    await page.keyboard.press('n');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('金额').fill('88.80');
    await dialog.getByLabel('用途说明').fill('E2E验收午餐');
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog).toBeHidden();

    const search = page.getByLabel('搜索账单');
    await search.fill('E2E验收午餐');
    await expect(page.getByText('E2E验收午餐').first()).toBeVisible();

    await page.getByRole('button', { name: '更多操作：E2E验收午餐' }).click();
    await page.getByRole('menuitem', { name: '删除' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: '删除', exact: true }).click();
    await expect(page.getByText('没有匹配的账单')).toBeVisible();
    await search.fill('');
  }

  expect(runtimeErrors, runtimeErrors.join('\n')).toEqual([]);
});
