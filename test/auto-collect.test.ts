/**
 * P2F-SUB-001: autoCollect at creation, and stop / resume / collection of a P2Flux-collected subscription.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createP2Flux, P2FluxError } from '../src/index.js'

const answering = (status: number, body: unknown) => {
  const calls: { url: string; body: Record<string, unknown> }[] = []
  const impl = (async (url: string, init: { body: string }) => {
    calls.push({ url, body: JSON.parse(init.body) })
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
  return { impl, calls }
}
const client = (f: typeof fetch) => createP2Flux({ apiUrl: 'https://api.p2flux.example', fetch: f })
const SETUP = { setup_token: 'p2setup.x', expires_at: 1, chain_id: 8453, contract: '0xc', amount: '10.000000', salt: '1' }
const VIEW = { subscription_id: `0x${'ab'.repeat(32)}`, collection: 'p2flux', state: 'stopped', next_attempt_at: null, last_period: 2, payments: 3, last_code: 'STOPPED_BY_MERCHANT', in_flight: null, authorization_revoked: false, effective_at: 1800000000 }

test('autoCollect is sent as auto_collect and echoed back; absent, nothing extra is sent (old behaviour)', async () => {
  const on = answering(200, { ...SETUP, auto_collect: true })
  const s = await client(on.impl).createSubscription({ recipient: '0x1', amount: '10', period: 86400, notifyUrl: 'https://shop/hook', autoCollect: true })
  assert.equal(on.calls[0]!.body.auto_collect, true)
  assert.equal(s.autoCollect, true)
  const off = answering(200, SETUP)
  const t = await client(off.impl).createSubscription({ recipient: '0x1', amount: '10', period: 86400 })
  assert.equal('auto_collect' in off.calls[0]!.body, false)
  assert.equal(t.autoCollect, undefined)
})

test('a refused autoCollect surfaces as an error - the SDK never retries without it', async () => {
  const { impl, calls } = answering(400, { error: 'INVALID_REQUEST', reason: 'AUTO_COLLECT_UNAVAILABLE' })
  await assert.rejects(client(impl).createSubscription({ recipient: '0x1', amount: '10', period: 86400, notifyUrl: 'https://shop/hook', autoCollect: true }), P2FluxError)
  assert.equal(calls.length, 1)
})

test('stop (token or id), resume and collection map the answer', async () => {
  const a = answering(200, VIEW)
  const v = await client(a.impl).stopSubscription('p2s2.k1.x.mac', { at: 'period_end' })
  assert.deepEqual(a.calls[0], { url: 'https://api.p2flux.example/v1/subscriptions/stop', body: { subscription: 'p2s2.k1.x.mac', at: 'period_end' } })
  assert.deepEqual([v.state, v.authorizationRevoked, v.inFlight, v.effectiveAt, v.payments], ['stopped', false, null, 1800000000, 3])
  const b = answering(200, { ...VIEW, state: 'active', next_attempt_at: 5 })
  const r = await client(b.impl).resumeSubscription({ subscriptionId: VIEW.subscription_id })
  assert.deepEqual(b.calls[0]!.body, { subscription_id: VIEW.subscription_id })
  assert.deepEqual([r.state, r.nextAttemptAt], ['active', 5])
  const c = answering(200, VIEW)
  await client(c.impl).subscriptionCollection('p2s2.k1.x.mac')
  assert.equal(c.calls[0]!.url, 'https://api.p2flux.example/v1/subscriptions/collection')
})
