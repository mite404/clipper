import { expect, test } from '@playwright/test';

test('a late layer proposal cannot replace a newer host revision', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => (await import('../tests/fixtures/reference-editor')).mount());
  await page.getByRole('button', { name: 'New slide' }).click();
  await page.getByRole('button', { name: 'Pick element' }).click();
  await page.locator('canvas #text-step-2').click();
  await page.getByRole('button', { name: 'Add to prompt' }).click();
  await page.route('**/chat/completions', async (route) => {
    await page.getByRole('button', { name: 'Revise in host' }).click();
    await expect(page.locator('canvas #text-step-2')).toHaveText('Review');
    await route.fulfill({
      json: { choices: [{ message: { role: 'assistant', content: '{"text":"Stale"}' } }] },
    });
  });
  await page
    .getByRole('textbox', { name: 'Describe the scene or a change' })
    .fill('Rename this stage');
  await page.getByRole('button', { name: 'Send prompt' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'slide changed' })).toBeVisible();
  await expect(page.locator('canvas #text-step-2')).toHaveText('Review');
  await expect(page.getByRole('button', { name: 'Accept edit' })).toHaveCount(0);
});
