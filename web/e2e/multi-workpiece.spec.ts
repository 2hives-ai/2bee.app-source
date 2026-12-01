/*
 * PARTS ON TWO WORKPIECES: THE PROGRAM IS THE ACTIVE WORKPIECE'S ONLY (bug hunt 2026-12-01).
 *
 * Until 2026-12-01 parts on 2+ workpieces were planned one workpiece at a time and the programs PASTED into one
 * file: no tool-change stop between them, an M30 in the middle, and the report kept workpiece #1's `ok`. Workpiece
 * #2 then cut with workpiece #1's last cutter. The founder chose "Active workpiece only": the program is the active
 * workpiece's, and a warning names the workpieces whose parts are NOT in it.
 *
 * Asserted on the EMITTED PROGRAM (the lane rule): no "(Workpiece #" banner, exactly one program end, and the
 * warning on screen.
 */
import { test, expect, type Page } from '@playwright/test';
import { seedTab } from './tab';

/* The landing tab is Designs; this is about the CNC tab. See e2e/tab.ts. */
test.beforeEach(async ({ page }) => {
  await seedTab(page, 'cnc');
});

async function openSection(page: Page, testid: string) {
  const head = page.getByTestId(testid).locator('.panel-head');
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
}

/** `id` is the picker row id, e.g. `mesh-sample:Marker triangle`. The picker is multi-select: Done closes it. */
async function addSample(page: Page, id: string, name: string) {
  await page.getByTestId('drawing-picker-trigger').click();
  await page.getByTestId(`drawing-picker-opt-${id}`).click();
  await page.getByTestId('drawing-picker-done').click();
  await expect(page.getByTestId('imported-name')).toContainText(name);
}

test('parts on two workpieces: one program, the active workpiece only, and a warning names the other', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?fixtures=1');
  await expect(page.getByTestId('status')).toBeVisible({ timeout: 30_000 });
  // The multi-tool fixture asks for a Z re-reference the default setup refuses; withdrawing it changes no cut.
  await page.getByTestId('probe-after-change').uncheck();
  await addSample(page, 'mesh-sample:Schools-kit solar plate', 'Schools-kit solar plate');

  await openSection(page, 'panel-stock'); // the workpiece tabs live in the Workpiece panel, collapsed by default
  await page.getByTestId('workpiece-add').click();
  await expect(page.getByTestId('workpiece-tab-1')).toBeVisible();
  await addSample(page, 'mesh-sample:Schools-kit solar plate', 'Schools-kit solar plate');
  /* Back to workpiece #1. Switching is what writes each workpiece's drawings into the list the planner reads, so
   * this is the state in which the old code pasted both programs together (measured 2026-12-01: without the
   * switch the old code planned one workpiece and this test could not see the bug). */
  await page.getByTestId('workpiece-tab-0').click();
  await expect(page.getByTestId('status')).not.toHaveText('', { timeout: 60_000 });
  await expect
    .poll(async () => {
      const st = await page.getByTestId('status').innerText();
      if (st === 'runnable') return st;
      const why = await page.getByTestId('blocked').innerText().catch(() => '(no blocked box)');
      return `${st}: ${why.replace(/\s+/g, ' ').slice(0, 900)}`;
    }, { timeout: 60_000 })
    .toBe('runnable');

  await openSection(page, 'panel-gcode');
  await page.getByTestId('toggle-gcode').click();
  const gcode = await page.getByTestId('gcode').innerText();
  expect(gcode, 'no second program pasted in').not.toContain('(Workpiece #');
  const ends = gcode.split('\n').filter((l) => /^\s*M(30|2)\b/.test(l)).length;
  expect(ends, 'exactly one program end').toBe(1);

  await openSection(page, 'panel-notes');
  await expect(page.getByTestId('panel-notes')).toContainText('This program is workpiece #1 ONLY');
  await expect(page.getByTestId('panel-notes')).toContainText('#2 (1 drawing)');
});
