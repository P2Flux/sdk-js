/**
 * Rounds 4/5 (P2F-TRON-COMPLETE-001 notes 61, 67): PAYMENT_FEE_PENDING (coin change fee not paid), a duplicate's
 * refund state (verify/recover and a link's manage view), and a Tron payment.paid's paid_at / block_number "0".
 * Additive only: answers without the new fields read exactly as before.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createP2Flux, normalizeWebhookEvent } from '../src/index.js'

const TXID = 'ab'.repeat(32)
const BASE_TX = '0x' + 'be'.repeat(32)
const REF = '0x' + '11'.repeat(32)
const stub = (path: string, body: Record<string, unknown>) =>
  createP2Flux({
    apiUrl: 'https://api-test.p2flux.com',
    fetch: (async (url: string) => ({ status: new URL(String(url)).pathname.endsWith(path) ? 200 : 404, json: async () => body })) as unknown as typeof fetch,
  })

test('PAYMENT_FEE_PENDING: not valid, action WAIT (never pay again), reason and status kept', async () => {
  const v = await stub('/v1/payments/verify', { valid: false, code: 'PAYMENT_FEE_PENDING', action: 'WAIT', reason: 'COIN_CHANGE_FEE_NOT_PAID', status: 'possible', tx_hash: BASE_TX }).verifyPayment('p2f1.x', BASE_TX)
  assert.equal(v.valid, false)
  if (v.valid) return
  assert.equal(v.code, 'PAYMENT_FEE_PENDING')
  assert.equal(v.action, 'WAIT')
  assert.equal(v.reason, 'COIN_CHANGE_FEE_NOT_PAID')
  assert.equal(v.status, 'possible')
})

test('duplicates carry refundedUnits / refundState; old answers unchanged', async () => {
  const dup = { network: 'tron', tx_id: TXID, amount: '10.000000', amount_units: '10000000', at: 1, refund_reference: `tron:${TXID}` }
  const v = await stub('/v1/payments/verify', { valid: true, tx_hash: BASE_TX, reference: REF, duplicates: [{ ...dup, refunded_units: '10000000', refund_state: 'refunded' }, dup] }).verifyPayment('p2f1.x', BASE_TX)
  assert.ok(v.valid)
  assert.equal(v.duplicates?.[0]?.refundState, 'refunded')
  assert.equal(v.duplicates?.[0]?.refundedUnits, '10000000')
  assert.deepEqual(v.duplicates?.[1], { network: 'tron', txId: TXID, amount: '10.000000', amountUnits: '10000000', at: 1, refundReference: `tron:${TXID}` })
  const u = await stub('/v1/payments/verify', { valid: true, tx_hash: BASE_TX, duplicates: [{ ...dup, refund_state: 'bogus' }] }).verifyPayment('p2f1.x', BASE_TX)
  assert.ok(u.valid && u.duplicates?.[0]?.refundState === undefined)
})

test("link manage view: duplicates with refundNeeded (false once refunded in full; absent means true)", async () => {
  const base = { kind: 'once', id: '0x' + '22'.repeat(16), chain_id: 84532, recipient: '0x' + '33'.repeat(20), amount: '10.00', amount_units: '10000000', created_at: 1, expires_at: 2, state: 'open', paid: true }
  const leg = { network: 'tron', tx_hash: '0x' + TXID, block_number: '0', reference: REF, amount_units: '10000000', timestamp: 5, final: true }
  const s = await stub('/v1/links/status', { ...base, duplicates: [{ ...leg, refund_needed: false, refunded_units: '10000000', refund_state: 'refunded' }, { ...leg, refund_needed: true }, leg] }).paymentLinkStatus({ manage: 'p2lm.x' } as never)
  assert.equal(s.duplicates?.length, 3)
  assert.equal(s.duplicates?.[0]?.refundNeeded, false)
  assert.equal(s.duplicates?.[0]?.refundState, 'refunded')
  assert.equal(s.duplicates?.[0]?.txId, TXID)
  assert.equal(s.duplicates?.[1]?.refundNeeded, true)
  assert.equal(s.duplicates?.[2]?.refundNeeded, true)
  const old = await stub('/v1/links/status', base).paymentLinkStatus({ manage: 'p2lm.x' } as never)
  assert.equal(old.duplicates, undefined)
})

test('Tron payment.paid: paid_at and block_number "0" pass through normalizeWebhookEvent', () => {
  const e = normalizeWebhookEvent({ id: 'evt', type: 'payment.paid', data: { network: 'tron', tx_id: TXID, block_number: '0', paid_at: 1765800000 } })
  assert.equal(e.paid_at, 1765800000)
  assert.equal(e.block_number, '0')
  assert.equal(e.txId, TXID)
})
