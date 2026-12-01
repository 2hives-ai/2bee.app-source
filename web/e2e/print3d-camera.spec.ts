/*
 * The printer card's camera view (founder 2026-12-01: "When I show camera show the camera canvas
 * instantly, and show it is connecting, than show the error message in the canvas.").
 *
 * Mounted through the DEV-ONLY harness `web/print3d.html`, like e2e/print3d.spec.ts, with the
 * printer bridge faked by `page.route` and the slicer bridge refused. No run of this file can
 * reach a real bridge or printer.
 *
 * What this watches:
 *   · pressing "Show camera" draws the frame at once, with "Connecting to the camera…" INSIDE it,
 *     while the first /v1/camera.jpg is still unanswered;
 *   · a failed ask puts the reason INSIDE that same frame, and a stream address carrying the access
 *     code (the bridge redacts it; this is the page's own second line) never reaches the screen;
 *   · a frame that arrives fills the same box, so the box does not change size;
 *   · bytes the browser cannot decode are reported inside the frame too.
 * NOT watched: the real bridge's camera reader (tools/printer-bridge has its own tests) and any
 * real camera.
 */
import { expect, test, type Page, type Route } from '@playwright/test';

const DEV = `http://127.0.0.1:${process.env.E2E_DEV_PORT ?? 5179}`;
const CODE = '31415926';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS' };

/** Fakes the printer bridge; `camera` answers /v1/camera.jpg. The slicer bridge is refused. */
async function fakes(page: Page, camera: (route: Route) => Promise<void> | void) {
  let asks = 0;
  await page.route('**/__print3d/**', (r) => r.abort('connectionrefused'));
  await page.route('http://127.0.0.1:8789/**', (r) => r.abort('connectionrefused'));
  const printer = async (route: Route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const path = new URL(route.request().url()).pathname.replace(/^\/__printer(?=\/)/, '');
    if (path === '/v1/check') return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ reachable: true, haveCode: true, printer: '192.168.50.151' }) });
    if (path === '/v1/camera.jpg') {
      asks += 1;
      return camera(route);
    }
    return route.fulfill({ status: 404, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ ok: false, error: 'no route' }) });
  };
  await page.route('**/__printer/**', printer);
  await page.route('http://127.0.0.1:8788/**', printer);
  return { asks: () => asks };
}

/** A real 160x90 JPEG made by the browser, so the <img> can decode it. */
async function jpeg(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    const g = c.getContext('2d')!;
    g.fillStyle = '#3a6';
    g.fillRect(0, 0, 160, 90);
    return c.toDataURL('image/jpeg').split(',')[1];
  });
  return Buffer.from(b64, 'base64');
}

test('show camera: the frame is there at once saying it connects; a failure is written inside it without the access code', async ({ page }) => {
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  await fakes(page, async (route) => {
    await held;
    await route.fulfill({
      status: 502,
      headers: { ...cors, 'content-type': 'application/json' },
      body: JSON.stringify({ ok: false, error: `camera reader stopped (exit 1): rtsps://bblp:${CODE}@192.168.50.151:322/streaming/live/1: Connection refused` }),
    });
  });
  await page.goto(`${DEV}/print3d.html`);
  await page.getByTestId('p3d-camera-toggle').click();
  const frame = page.getByTestId('p3d-camera-frame');
  // The first ask is still unanswered: the frame is already drawn, and says so inside it.
  await expect(frame).toBeVisible();
  await expect(frame.getByTestId('p3d-camera-connecting')).toHaveText('Connecting to the camera…');
  const box = await frame.boundingBox();
  expect(box && box.width > 100 && box.height > 50).toBe(true);
  release();
  const err = frame.getByTestId('p3d-camera-err');
  await expect(err).toContainText('No picture from the camera.');
  await expect(err).toContainText('camera reader stopped (exit 1)');
  await expect(err).toContainText('Connection refused');
  await expect(frame.getByTestId('p3d-camera-connecting')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(CODE);
  await expect(page.locator('body')).not.toContainText('rtsps://');
  // The frame kept its size: the error took its place, nothing jumped.
  const after = await frame.boundingBox();
  expect(after?.height).toBeCloseTo(box!.height, 0);
});

test('show camera: the first frame fills the same box the connecting state held', async ({ page }) => {
  // Made on a blank page, before the fakes exist and before the app could ask any bridge.
  await page.goto('about:blank');
  const pic = await jpeg(page);
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  await fakes(page, async (route) => {
    await held;
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'image/jpeg' }, body: pic });
  });
  await page.goto(`${DEV}/print3d.html`);
  await page.getByTestId('p3d-camera-toggle').click();
  const frame = page.getByTestId('p3d-camera-frame');
  await expect(frame.getByTestId('p3d-camera-connecting')).toBeVisible();
  const box = await frame.boundingBox();
  release();
  await expect(frame.getByTestId('p3d-camera-img')).toBeVisible();
  await expect.poll(() => frame.getByTestId('p3d-camera-img').evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBe(160);
  await expect(frame.getByTestId('p3d-camera-connecting')).toHaveCount(0);
  await expect(frame.getByTestId('p3d-camera-err')).toHaveCount(0);
  const after = await frame.boundingBox();
  expect(after?.height).toBeCloseTo(box!.height, 0);
  // Hide takes the frame away.
  await page.getByTestId('p3d-camera-toggle').click();
  await expect(frame).toHaveCount(0);
});

test('show camera: bytes the browser cannot show are reported inside the frame', async ({ page }) => {
  await fakes(page, (route) => route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'image/jpeg' }, body: Buffer.from('not a jpeg') }));
  await page.goto(`${DEV}/print3d.html`);
  await page.getByTestId('p3d-camera-toggle').click();
  await expect(page.getByTestId('p3d-camera-frame').getByTestId('p3d-camera-err')).toContainText('cannot show');
});
