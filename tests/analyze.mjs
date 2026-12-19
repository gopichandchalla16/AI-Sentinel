import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POST } from '../app/api/analyze/route.ts';

const signature = '1'.repeat(88);
const transaction = { signatures: [signature], message: { instructions: [], accountKeys: [] } };
const valid = { transaction, meta: { err: null, fee: 5000, preBalances: [6000], postBalances: [1000] } };

async function scan(t, reply, url = 'https://rpc.invalid') {
  for (const key of ['HELIUS_RPC', 'NEXT_PUBLIC_HELIUS_RPC', 'GEMINI_API_KEY']) {
    const old = process.env[key];
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
    delete process.env[key];
  }
  process.env.HELIUS_RPC = url;
  t.mock.method(globalThis, 'fetch', reply);
  return POST(new Request('https://local.invalid/api/analyze', {
    method: 'POST', body: JSON.stringify({ signature }),
  }));
}

for (const [name, status, reply, url] of [
  ['missing configuration', 503, () => Response.json({ result: valid }), ''],
  ['not found', 404, () => Response.json({ result: null })],
  ['RPC error', 503, () => Response.json({ error: { code: -32000 } })],
  ['HTTP failure', 503, () => Response.json({}, { status: 502 })],
  ['timeout', 503, () => { throw new Error('timeout'); }],
  ['missing metadata', 503, () => Response.json({ result: { transaction, meta: null } })],
  ['invalid payload', 503, () => Response.json({ result: {} })],
  ['wrong transaction', 503, () => Response.json({ result: {
    ...valid, transaction: { ...transaction, signatures: ['different'] },
  } })],
]) {
  test(name, async t => {
    const response = await scan(t, reply, url);
    const data = await response.json();
    assert.equal(response.status, status);
    assert.ok(data.error);
    for (const field of ['riskScore', 'verdict', 'recommendation']) assert.ok(!(field in data));
  });
}

test('valid RPC response still reaches the rule engine', async t => {
  const response = await scan(t, () => Response.json({ result: valid }));
  assert.equal(response.status, 200);
  assert.match((await response.json()).dataSource, /Rule-Based Engine/);
});

test('matching enhanced record is accepted', async t => {
  const res = await scan(t, () => Response.json([{ signature, instructions: [] }]),
    'https://rpc.invalid/?api-key=test');
  assert.equal(res.status, 200);
  assert.match((await res.json()).dataSource, /Enhanced/);
});

test('mismatched enhanced record falls back to raw RPC', async t => {
  const res = await scan(t, url => String(url).startsWith('https://rpc.invalid')
    ? Response.json({ result: valid })
    : Response.json([{ signature: 'other', instructions: [] }]), 'https://rpc.invalid/?api-key=test');
  assert.equal(res.status, 200);
  assert.doesNotMatch((await res.json()).dataSource, /Enhanced/);
});
