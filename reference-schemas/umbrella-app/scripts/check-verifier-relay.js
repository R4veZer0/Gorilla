'use strict';
// Verifies the public access-verifier front door the app ships with.
//
// The app must never name the hosted worker directly, so this checks that
// https://auroraforge.live/api/* behaves like the verifier and never leaks the
// worker hostname back to the caller.
//
// Usage: node scripts/check-verifier-relay.js [baseUrl]

const base = (process.argv[2] || 'https://auroraforge.live').replace(/\/$/, '');
const leak = 'workers.dev';

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function main() {
  // 1. The retired email path answers with the verifier's own JSON error.
  const verify = await fetch(`${base}/api/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: '{}',
  });
  const verifyBody = await verify.text();
  let verifyJson = null;
  try { verifyJson = JSON.parse(verifyBody); } catch { /* stays null */ }
  check('POST /api/verify reaches the verifier', verify.status === 410 && verifyJson?.code === 'oauth_required', `${verify.status} ${verifyJson?.code || verifyBody.slice(0, 60)}`);

  // 2. Sign-in start returns Patreon's authorize URL, not the worker's.
  const start = await fetch(`${base}/api/oauth/start?redirect_uri=${encodeURIComponent('http://127.0.0.1:45999/patreon-callback')}&state=relaycheck0123456789`, {
    redirect: 'manual',
    headers: { accept: 'application/json' },
  });
  const location = start.headers.get('location') || '';
  check('GET /api/oauth/start returns a 302', start.status === 302, String(start.status));
  check('sign-in goes straight to Patreon', location.startsWith('https://www.patreon.com/'), location.split('?')[0] || '(no location)');
  // The registered callback is the neutral front door, so the sign-in URL the app opens and
  // the browser follows must not contain the hosted worker's hostname at all.
  check('sign-in URL does not name the worker host', !location.includes(leak));
  const callback = new URL(location).searchParams.get('redirect_uri') || '';
  check('registered callback is the neutral front door', callback.startsWith(`${base}/api/oauth/callback`), callback || '(none)');

  // 3. The verify leg answers with the verifier's JSON, not an HTML error page.
  const post = await fetch(`${base}/api/oauth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ code: 'relaycheck', state: 'relaycheck0123456789' }),
  });
  const postBody = await post.text();
  let postJson = null;
  try { postJson = JSON.parse(postBody); } catch { /* stays null */ }
  check('POST /api/oauth/verify returns verifier JSON', postJson !== null && typeof postJson.code === 'string', `${post.status} ${postJson?.code || postBody.slice(0, 60)}`);
  check('verify response does not name the worker host', !postBody.includes(leak));

  if (failures) {
    console.error(`\n${failures} check(s) failed`);
    process.exit(1);
  }
  console.log('\nverifier front door passed');
}

main().catch((error) => {
  console.error(`front door check failed: ${error.message}`);
  process.exit(1);
});
