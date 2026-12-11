import assert from 'node:assert/strict';
import test from 'node:test';
import { ITAConnect, ConnectError } from '../dist/index.js';
import { clientCredentials } from '../dist/server.js';

test('cursor, authorization and cancellation are passed to fetch', async () => {
  const signal = new AbortController().signal;
  const ita = new ITAConnect({ accessToken: 'fixture-token', fetch: async (url, options) => {
    assert.equal(url.searchParams.get('cursor'), 'next/123');
    assert.equal(url.searchParams.get('limit'), '10');
    assert.equal(options.headers.Authorization, 'Bearer fixture-token');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.signal, signal);
    return Response.json({ items: [], next_cursor: '' });
  } });
  await ita.posts.list({ cursor: 'next/123', limit: 10, signal });
  await assert.rejects(() => ita.posts.list({ limit: 51 }), /invalid_limit/);
});

test('HTTP errors preserve status and retry delay', async () => {
  const ita = new ITAConnect({ accessToken: 'fixture-token', fetch: async () =>
    Response.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '5' } }) });
  await assert.rejects(() => ita.community.get(), error =>
    error instanceof ConnectError && error.status === 429 && error.retryAfter === 5);
});

test('concurrent credential requests share one exchange', async () => {
  let count = 0;
  const source = clientCredentials({ clientId: 'fixture-client', clientSecret: 'fixture-only',
    fetch: async () => { count++; return Response.json({ access_token: 'fixture-token', token_type: 'Bearer', expires_in: 600, scope: 'posts:read' }); } });
  assert.deepEqual(await Promise.all([source.accessToken(), source.accessToken()]), ['fixture-token','fixture-token']);
  assert.equal(count, 1);
  source.invalidate();
  await source.accessToken();
  assert.equal(count, 2);
});

test('structured blogs use typed document payload and optimistic revision', async () => {
  const doc = {type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Olá ITA'}]}]};
  const base = '2026-12-06T12:00:00Z';
  const id = '00000000-0000-4000-8000-000000000001';
  const requests = [];
  const ita = new ITAConnect({accessToken:'fixture-token',fetch:async(url,options)=>{
    requests.push({method:options.method,body:JSON.parse(options.body),key:options.headers['Idempotency-Key']});
    return Response.json({uuid:id});
  }});
  await ita.posts.create({title:'Blog',post_type:'blog',document:doc},{idempotencyKey:'create-blog-fixture-01'});
  await ita.posts.update(id,{document:doc,base_updated_at:base},{idempotencyKey:'update-blog-fixture-01'});
  assert.equal(requests[0].method,'POST');
  assert.equal(requests[0].body.post_type,'blog');
  assert.deepEqual(JSON.parse(requests[0].body.document),doc);
  assert.equal(requests[1].method,'PATCH');
  assert.equal(requests[1].body.base_updated_at,base);
  assert.deepEqual(JSON.parse(requests[1].body.document),doc);
  assert.equal(requests[1].key,'update-blog-fixture-01');
});
