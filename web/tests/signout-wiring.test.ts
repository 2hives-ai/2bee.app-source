// The header Sign out button (founder 2026-11-30: "how can I sign out from 2bee.app?"). There was none while signed in:
// the passkey session is an HttpOnly cookie only the server can end, and the one Sign out button (AuthGate, not-admin
// state) went to the Cognito logout page, which ends nothing on our server.
// ⚠ SOURCE-TEXT GUARD, like authgate-wiring.test.ts: App.tsx cannot be rendered in node, and the e2e suite runs with auth
// absent, where the button is hidden on purpose. It proves the wiring is unchanged, not that a browser ran it.
// signOutPasskey itself (the POST to /api/auth/signout) is covered in passkey-auth.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const btn = src.slice(src.indexOf('data-testid="sign-out"') - 400, src.indexOf('data-testid="sign-out"') + 50);

test('the header has a Sign out button that ends the SERVER session before reloading', () => {
  assert.ok(src.includes('data-testid="sign-out"'), 'no Sign out button in the header');
  const a = btn.indexOf('await signOutPasskey()'), r = btn.indexOf("window.location.assign('/')");
  assert.ok(a >= 0 && r > a, 'the button must await signOutPasskey() and only then reload');
  assert.ok(btn.includes('clearTokens()'), 'Cognito tokens held by the page must be dropped too');
});

test('the button is shown wherever auth is configured, and never sends to the Cognito logout page', () => {
  assert.match(src, /authConfigState\(\) !== 'absent' && \(\s*<button[\s\S]{0,400}data-testid="sign-out"/);
  assert.ok(!/\blogout\(\)/.test(btn), 'the header button must not call the Cognito logout()');
});
