// Kreola token cache. No emulator or network needed.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTokenCache } = require('../lib/kreola-token.js');

const jwt = (expSeconds) => `h.${Buffer.from(JSON.stringify({ exp: expSeconds })).toString('base64url')}.s`;
const unauthorized = () => Object.assign(new Error('401'), { response: { status: 401 } });

function setup(token = (n) => `token-${n}`) {
  const state = { signIns: 0, time: 0 };
  const cache = createTokenCache(async () => token(++state.signIns), () => state.time);
  return { state, cache };
}

describe('Kreola token cache', () => {
  it('signs in once for parallel and later calls, once per environment', async () => {
    const { state, cache } = setup();
    await Promise.all([cache.get('prod'), cache.get('prod')]);
    await cache.get('prod');
    assert.equal(state.signIns, 1);
    await cache.get('dev');
    assert.equal(state.signIns, 2);
  });

  it('refreshes shortly before the JWT expires', async () => {
    const { state, cache } = setup(() => jwt(3600));
    await cache.get('prod');
    state.time = 3_539_000;
    await cache.get('prod');
    assert.equal(state.signIns, 1);
    state.time = 3_541_000;
    await cache.get('prod');
    assert.equal(state.signIns, 2);
  });

  it('does not cache a failed sign-in', async () => {
    let calls = 0;
    const cache = createTokenCache(async () => {
      if (++calls === 1) throw new Error('down');
      return 'ok';
    });
    await assert.rejects(cache.get('prod'), /down/);
    assert.equal(await cache.get('prod'), 'ok');
  });

  it('signs in again once when the API rejects the token', async () => {
    const { state, cache } = setup();
    const result = await cache.run('prod', async (token) => {
      if (token === 'token-1') throw unauthorized();
      return token;
    });
    assert.equal(result, 'token-2');
    assert.equal(state.signIns, 2);
    await assert.rejects(cache.run('prod', async () => { throw unauthorized(); }), /401/);
    assert.equal(state.signIns, 3);
  });
});
