/*
 * 2bee.cad — the chat view (founder 2026-10-15: "2bee.cad should be only a chat
 * interface and a 3d visualization, no menus, nothing else right now, may be a
 * save button?").
 *
 * The model endpoint is answered by `page.route`, so nothing leaves the
 * machine. Asserted on what the user SEES: no menu bar and no editor, a chat
 * request changes the 3D model's size, Undo puts it back, and Save stores it.
 */
import { test, expect } from '@playwright/test';
import { seedTab } from './tab';

const ENDPOINT = 'http://127.0.0.1:9/v1/chat/completions';
const TALLER = 'cube([30, 20, 60]);\n';

test.beforeEach(async ({ page }) => {
  await seedTab(page, 'cad');
  await page.addInitScript(
    ([endpoint]) => {
      window.localStorage.setItem('2bee.app.cad.view', 'chat');
      window.localStorage.setItem(
        '2bee.app.cad.session',
        JSON.stringify({ v: 1, src: 'cube([30, 20, 10]);\n', baseline: '', savedName: null, undoStep: null, camera: null }),
      );
      window.localStorage.setItem(
        '2bee.app.cad.ask',
        JSON.stringify({ endpoint, model: 'test', apiKey: 'k', rememberKey: true, timeoutMs: 20000 }),
      );
    },
    [ENDPOINT],
  );
  await page.route(ENDPOINT, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: '```openscad\n' + TALLER + '```' } }] }),
    }),
  );
});

test('chat view: no menus, a request changes the model, Undo puts it back, Save stores it', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-cad').click();
  await expect(page.getByTestId('cad-chat')).toBeVisible();
  await expect(page.getByTestId('cad-toolbar')).toHaveCount(0);
  await expect(page.getByTestId('cad-source')).toHaveCount(0);
  await expect(page.getByTestId('cad-preview-canvas')).toBeVisible();

  await page.getByTestId('cad-chat-prompt').fill('make it 60 mm tall');
  await page.getByTestId('cad-chat-send').click();
  const reply = page.getByTestId('cad-chat-reply').last();
  await expect(reply).toContainText('Now 30 × 20 × 60 mm');

  await page.getByTestId('cad-chat-undo').click();
  await expect(reply).toContainText('Back to 30 × 20 × 10 mm');

  await page.getByTestId('cad-save').click();
  await page.getByTestId('cad-quick-save-name').fill('chat test block');
  await page.getByTestId('cad-quick-save-go').click();
  await expect(page.locator('.cad-simple-bar')).toContainText('Saved · chat test block');
  // Founder 2026-11-13: Save stores the 3D view as the design's picture, so the
  // Mine card on the design page shows it without a separate "Save thumbnail".
  const thumb = await page.evaluate(() => localStorage.getItem('2bee.app.thumb.chat test block'));
  expect(thumb).toContain('data:image/png');
});

/*
 * Founder 2026-12-01: "In the cad I should able to see the code somewhere or open it up (no need to show it
 * constantly!)", then "and edit the code". Closed by default; Code opens it; a typed edit is the text the next
 * chat request sends; the open/closed choice survives a reload; Hide code takes it away again.
 */
test('chat view: the code is hidden until Code is pressed, can be edited, and the edit is what the AI gets', async ({ page }) => {
  const bodies: string[] = [];
  page.on('request', (r) => {
    if (r.url() === ENDPOINT && r.method() === 'POST') bodies.push(r.postData() ?? '');
  });
  await page.goto('/');
  await page.getByTestId('tab-cad').click();
  await expect(page.getByTestId('cad-chat')).toBeVisible();
  const toggle = page.getByTestId('cad-code-toggle');
  const code = page.getByTestId('cad-chat-code');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(code).toHaveCount(0);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(code).toBeVisible();
  await expect(code).toHaveValue('cube([30, 20, 10]);\n');
  await expect(page.getByTestId('cad-preview-canvas')).toBeVisible();

  await code.fill('cube([30, 20, 25]); // typed by hand\n');
  await expect(page.getByTestId('cad-dirty')).toBeVisible();
  await page.getByTestId('cad-chat-prompt').fill('make it 60 mm tall');
  await page.getByTestId('cad-chat-send').click();
  await expect(page.getByTestId('cad-chat-reply').last()).toContainText('Now 30 × 20 × 60 mm');
  expect(bodies.length).toBeGreaterThan(0);
  expect(bodies[0]).toContain('cube([30, 20, 25]); // typed by hand');
  // The AI's change lands in the open panel too: one text, not two copies.
  await expect(code).toHaveValue(/^cube\(\[30, 20, 60\]\);\s*$/);

  await page.reload();
  await page.getByTestId('tab-cad').click();
  await expect(page.getByTestId('cad-chat-code')).toBeVisible();
  await page.getByTestId('cad-code-toggle').click();
  await expect(page.getByTestId('cad-chat-code')).toHaveCount(0);
  await page.reload();
  await page.getByTestId('tab-cad').click();
  await expect(page.getByTestId('cad-chat')).toBeVisible();
  await expect(page.getByTestId('cad-chat-code')).toHaveCount(0);
});

/*
 * Founder 2026-12-01: a reply that deleted `use <...>` and drew its own guess of the part was applied, and he got "a
 * different object". Now such a reply is not applied, the chat says why, and the code is unchanged. The session is
 * seeded WITH its library (path + files), which is also the restore this change added.
 */
test('chat view: a reply that drops a use and invents the part is refused, the code unchanged', async ({ page }) => {
  const MOUNT = 'use <part.scad>\nwidth = 30;\npart(width);\n';
  const PART = 'module part(w) cube([w, 20, 10]);\n';
  await page.addInitScript(
    ([mount, part]) => {
      window.localStorage.setItem(
        '2bee.app.cad.session',
        JSON.stringify({ v: 1, src: mount, baseline: '', savedName: null, undoStep: null, camera: null, path: 'm/mount.scad', files: { 'm/mount.scad': mount, 'm/part.scad': part } }),
      );
      window.localStorage.setItem('2bee.app.cad.chat-code', '1');
    },
    [MOUNT, PART],
  );
  await page.unroute(ENDPOINT);
  await page.route(ENDPOINT, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: '```openscad\n// Self-contained: geometry inlined.\ncube([45, 20, 10]);\n```' } }] }),
    }),
  );
  await page.goto('/');
  await page.getByTestId('tab-cad').click();
  await expect(page.getByTestId('cad-files-used')).toContainText('part.scad');
  await page.getByTestId('cad-chat-prompt').fill('make it 45 mm wide');
  await page.getByTestId('cad-chat-send').click();
  const reply = page.getByTestId('cad-chat-reply').last();
  await expect(reply).toContainText('Not changed. The reply removed use/include <part.scad>');
  await expect(page.getByTestId('cad-chat-code')).toHaveValue(MOUNT);
  await expect(page.getByTestId('cad-chat-open-file')).toBeVisible();
});
