// A DESIGN THAT `use`s ANOTHER FILE KEEPS THAT FILE AFTER A TAB SWITCH AND A RELOAD.
//
// Founder 2026-12-01: the Y limit-switch mount came back in 2bee.cad without its library. Its
// `use <cnc_limit_switch_bracket_3d.scad>` no longer resolved, the Files line was gone, and an AI change
// then replaced that line with invented geometry ("a different object"). The cad session stored only the
// text; it now stores the open file's path and the design's files too (cad/session.ts).
//
// Asserted on what the user sees: the Files line names the used file, and the 3D view is trusted (it
// built), after opening from the Designs page, after visiting another tab, and after a reload.

import { expect, test, type Page } from '@playwright/test';
import { seedTab } from './tab';

const ID = '2bee-cnc-machine-cnc-limit-switch-y-mount-3d';

async function expectResolved(page: Page) {
  const panel = page.getByTestId('tabpanel-cad');
  await expect(panel.getByTestId('cad-files-open')).toContainText('cnc_limit_switch_y_mount_3d.scad', { timeout: 30_000 });
  await expect(panel.getByTestId('cad-files-used')).toContainText('cnc_limit_switch_bracket_3d.scad');
  await expect(panel.getByTestId('cad-preview')).toHaveAttribute('data-trust', 'trusted', { timeout: 60_000 });
}

test('the Y mount keeps its used bracket file across a tab switch and a reload', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('2bee.app.cad.view', 'chat'));
  await seedTab(page, 'shop');
  await page.goto('/');
  await page.getByTestId('shop-search').fill('limit switch');
  await page.getByTestId(`shop-open-${ID}`).click();
  await expect(page.getByTestId('tab-cad')).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 });
  await expectResolved(page);

  await page.getByTestId('tab-shop').click();
  await page.getByTestId('tab-cad').click();
  await expectResolved(page);

  // the session write is debounced (SESSION_SAVE_MS); wait until the stored session has the library
  await expect
    .poll(() => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('2bee.app.cad.session') || '{}').files || {}).length))
    .toBeGreaterThan(1);
  await page.reload();
  await page.getByTestId('tab-cad').click();
  await expectResolved(page);
});

// Founder 2026-12-01: "I have reopened the file: NOTHING DRAWN ... 8 construct(s) were refused". The Mine record held
// only the open file's text. Save now stores the files it uses, and Mine reopens with them.
test('saved from cad, reopened from Mine: the Y mount still draws (its used file is saved with it)', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('2bee.app.cad.view', 'chat'));
  await seedTab(page, 'shop');
  await page.goto('/');
  await page.getByTestId('shop-search').fill('limit switch');
  await page.getByTestId(`shop-open-${ID}`).click();
  await expect(page.getByTestId('tab-cad')).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 });
  await expectResolved(page);

  await page.getByTestId('cad-save').click();
  await page.getByTestId('cad-quick-save-name').fill('limit switch e2e');
  await page.getByTestId('cad-quick-save-go').click();
  await expect(page.locator('.cad-simple-bar')).toContainText('Saved · limit switch e2e', { timeout: 30_000 });

  await page.getByTestId('tab-shop').click();
  await page.getByTestId('shop-show-mine').click();
  const card = page.getByTestId('shop-mine-card').filter({ hasText: 'limit switch e2e' });
  await expect(card).toContainText('It carries the 1 file it uses.');
  await page.getByTestId('shop-mine-open-cad-limit switch e2e').click();
  await expect(page.getByTestId('tab-cad')).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 });
  await expectResolved(page);
});

// Founder 2026-12-01: "Can the system save the file as a new version? like "Saved · CNC limit switch bracket
// (cnc_limit_switch_bracket_z) 6" became just version 6?", then "merge the old copies". Opening the same design
// again and saving it is version 2 of ONE name, not "<name> 2"; numbered copies are offered as one merge.
test('the same design saved twice is version 2 of one name, and numbered copies merge into versions', async ({ page }) => {
  test.setTimeout(240_000); // three catalogue opens, each a full evaluation of the design
  await page.addInitScript(() => localStorage.setItem('2bee.app.cad.view', 'chat'));
  await seedTab(page, 'shop');
  await page.goto('/');
  const openFromCatalogue = async () => {
    await page.getByTestId('tab-shop').click();
    await page.getByTestId('shop-show-all').click();
    await page.getByTestId('shop-search').fill('limit switch');
    await page.getByTestId(`shop-open-${ID}`).click();
    await expect(page.getByTestId('tab-cad')).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 });
    await expectResolved(page);
  };
  const bar = page.locator('.cad-simple-bar');

  await openFromCatalogue();
  await page.getByTestId('cad-save').click();
  const name = page.getByTestId('cad-quick-save-name');
  await expect(name).not.toHaveValue('');
  const base = await name.inputValue();
  await expect(page.getByTestId('cad-quick-save-go')).toHaveText('Save');
  await page.getByTestId('cad-quick-save-go').click();
  await expect(bar).toContainText(`Saved · ${base} · version 1`, { timeout: 30_000 });

  // The old rule prefilled "<base> 2" here. Unchanged, saving it again is not a new version.
  await openFromCatalogue();
  await page.getByTestId('cad-save').click();
  await expect(name).toHaveValue(base);
  await expect(page.getByTestId('cad-quick-save-go')).toHaveText('Save (no change, stays version 1)');
  await page.getByTestId('cad-quick-save').getByRole('button', { name: 'Cancel' }).click();
  // Changed, it is version 2.
  await page.getByTestId('cad-code-toggle').click();
  const code = page.getByTestId('cad-chat-code');
  await code.fill((await code.inputValue()) + '\n// e2e: version 2\n');
  await page.getByTestId('cad-save').click();
  await expect(name).toHaveValue(base);
  await expect(page.getByTestId('cad-quick-save-go')).toHaveText('Save as version 2', { timeout: 30_000 });
  await page.getByTestId('cad-quick-save-go').click();
  await expect(bar).toContainText(`Saved · ${base} · version 2`, { timeout: 30_000 });
  await page.getByTestId('cad-saved').click();
  await expect(page.getByTestId('cad-version-row')).toHaveCount(2);

  // A copy under the old-style name, as the previous Save made them. A design that has a name saves without asking
  // (File → Save), so the copy needs a fresh open with no name, as the old flow had.
  await openFromCatalogue();
  await page.getByTestId('cad-save').click();
  await name.fill(`${base} 2`);
  await expect(page.getByTestId('cad-quick-save-go')).toHaveText('Save');
  await page.getByTestId('cad-quick-save-go').click();
  await expect(bar).toContainText(`Saved · ${base} 2 · version 1`, { timeout: 30_000 });

  await page.getByTestId('tab-shop').click();
  await page.getByTestId('shop-search').fill('');
  await page.getByTestId('shop-show-mine').click();
  await expect(page.getByTestId('shop-mine-merge-group')).toContainText(`“${base} 2”`);
  await page.getByTestId('shop-mine-merge-go').click();
  await expect(page.getByTestId('shop-mine-merge-said')).toContainText('Version 3 is the latest');
  await expect(page.getByTestId('shop-mine-card').filter({ hasText: `${base} 2` })).toHaveCount(0);
  await expect(page.getByTestId('shop-mine-card').filter({ hasText: base })).toContainText('Version 3');
});
