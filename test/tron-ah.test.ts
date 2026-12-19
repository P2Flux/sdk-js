/**
 * Backend items A-H (P2F-TRON-COMPLETE-001): duplicates and refund references of a dual order, payment.duplicate,
 * one open refund per payment, final link payments, a direct Tron setup used once (by-setup, redeliver,
 * duplicate_of), and the not-found window. Answers copied from core feat/tron-backend-subs (b2c31a8) tests and
 * docs/openapi.json; every Base-only answer must read exactly as before.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPrivateKey, sign } from 'node:crypto'
import { createP2Flux, P2FluxError, refundInProgress } from '../src/index.js'

const TRON = 'TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7'
const BASE = '0x' + '33'.repeat(20)
const TXID = 'ab'.repeat(32)
const BASE_TX = '0x' + 'be'.repeat(32)
const REF = '0x' + '11'.repeat(32)

const tok = (prefix: string, payload: Record<string, unknown> = {}) =>
  `${prefix}.k1.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${'cd'.repeat(32)}`

type Call = { url: string; body: Record<string, unknown> | undefined }
const api = (answers: Record<string, [number, Record<string, unknown>]> = {}) => {
  const calls: Call[] = []
  const impl = (async (url: string, init: { method: string; body?: string }) => {
    calls.push({ url: String(url), body: init.body === undefined ? undefined : JSON.parse(init.body) })
    const path = new URL(String(url)).pathname
    const side = path.startsWith('/tron/') ? 'tron:' : 'base:'
    const bare = path.replace(/^\/tron/, '')
    const [status, body] = answers[side + bare] ?? answers[bare] ?? [200, {}]
    return { status, json: async () => body } as never
  }) as unknown as typeof fetch
  return { impl, calls }
}
const p2flux = (impl: typeof fetch) => createP2Flux({ apiUrl: 'https://api-test.p2flux.com', fetch: impl })

const KID = '790901b82a89fe50'
const KEYS = { [KID]: 'DXVQdU4IAKXSN-71gmA1dmubPloVhoqUCrKJlYeI47A' }
const T = 1_800_000_000
const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 0x5a)]), format: 'der', type: 'pkcs8' })
const signed = (body: string) => `t=${T},kid=${KID},v1=${sign(null, Buffer.from(`${T}.${body}`), privateKey).toString('base64url')}`

// --- B/E: verify and recover of a dual order -------------------------------------------------------------------

const dualVerify = { valid: true, tx_hash: BASE_TX, reference: REF, amount: '10.000000', refund_reference: `base:${BASE_TX}`, duplicates: [{ network: 'tron', tx_id: TXID, amount: '10.000000', amount_units: '10000000', at: 1765800000, refund_reference: `tron:${TXID}` }] }

test('B: verify of a dual order names its own refund reference and every duplicate', async () => {
  const { impl } = api({ '/v1/payments/verify': [200, dualVerify] })
  const v = await p2flux(impl).verifyPayment('p2f1.x', BASE_TX)
  assert.ok(v.valid)
  assert.equal(v.refundReference, `base:${BASE_TX}`)
  assert.deepEqual(v.duplicates, [{ network: 'tron', txId: TXID, amount: '10.000000', amountUnits: '10000000', at: 1765800000, refundReference: `tron:${TXID}` }])
  assert.equal(v.duplicatesIncomplete, undefined)
})

test('B: the other side unreadable - still valid, duplicates marked incomplete; a coin change payment has no reference', async () => {
  const { impl } = api({ '/v1/payments/verify': [200, { valid: true, network: 'tron', tx_id: TXID, reference: REF, refund_reference: `tron:${TXID}`, duplicates: [], duplicates_incomplete: true }] })
  const v = await p2flux(impl).verifyPayment('p2f1.x', '0x' + TXID)
  assert.ok(v.valid && v.duplicatesIncomplete === true && v.duplicates?.length === 0 && v.network === 'tron')
  const cc = api({ '/v1/payments/verify': [200, { valid: true, tx_hash: BASE_TX, duplicates: [{ network: 'tron', tx_id: BASE_TX, amount: '1.000000', amount_units: '1000000', at: 1, coin_change: true }] }] })
  const c = await p2flux(cc.impl).verifyPayment('p2f1.x', BASE_TX)
  assert.ok(c.valid && c.duplicates?.[0]?.coinChange === true && c.duplicates[0].refundReference === undefined)
})

test('B: the losing payment verified - PAYMENT_ALREADY_PROCESSED with its own refund reference (Tron answer)', async () => {
  const intent = tok('p2t2', { reference: REF })
  const { impl } = api({ 'tron:/v1/payments/verify': [200, { valid: false, code: 'PAYMENT_ALREADY_PROCESSED', reason: 'PAID_ON_OTHER_NETWORK', refund_reference: `tron:${TXID}` }] })
  const v = await p2flux(impl).verifyPayment(intent, TXID)
  assert.ok(!v.valid && v.code === 'PAYMENT_ALREADY_PROCESSED' && v.reason === 'PAID_ON_OTHER_NETWORK' && v.refundReference === `tron:${TXID}`)
})

test('B: recoverPayment carries duplicates too (Base and Tron routes)', async () => {
  const { impl } = api({ '/v1/payments/recover': [200, { found: true, ...dualVerify }] })
  const r = await p2flux(impl).recoverPayment('p2f1.x')
  assert.ok(r.found && r.refundReference === `base:${BASE_TX}` && r.duplicates?.[0]?.txId === TXID)
  const intent = tok('p2t2', { reference: REF })
  const tron = api({ 'tron:/v1/payments/verify': [200, { valid: true, network: 'tron', tx_id: TXID, reference: REF, refund_reference: `tron:${TXID}`, duplicates: [{ network: 'base', tx_id: BASE_TX, amount: '10.000000', amount_units: '10000000', at: 2, refund_reference: `base:${BASE_TX}` }] }] })
  const t = await p2flux(tron.impl).recoverPayment(intent)
  assert.ok(t.found && t.refundReference === `tron:${TXID}` && t.duplicates?.[0]?.network === 'base' && t.duplicates[0].refundReference === `base:${BASE_TX}`)
})

test('B: a Base-only answer reads exactly as before - no new keys', async () => {
  const { impl } = api({ '/v1/payments/verify': [200, { valid: true, tx_hash: BASE_TX, reference: REF, amount: '10.00' }], '/v1/payments/recover': [200, { found: true, tx_hash: BASE_TX, valid: true }] })
  const v = await p2flux(impl).verifyPayment('p2f1.x', BASE_TX)
  const r = await p2flux(impl).recoverPayment('p2f1.x')
  for (const k of ['refundReference', 'duplicates', 'duplicatesIncomplete', 'window', 'expiresAt', 'watchUntil']) {
    assert.ok(!(k in v) && !(k in r), k)
  }
})

test('E: notifyDuplicates is sent on payments and links only when set, and its echo read back', async () => {
  const pay = api({ '/v1/payments': [200, { intent: 'p2f1.x', reference: REF, amount: '10.00', pay: {}, tron_recipient: TRON, notify_url: 'https://shop.example/hook', notify_duplicates: true }] })
  const made = await p2flux(pay.impl).createPayment({ recipient: BASE, amount: '10.00', tronRecipient: TRON, notifyUrl: 'https://shop.example/hook', notifyDuplicates: true })
  assert.equal(pay.calls[0]!.body!.notify_duplicates, true)
  assert.equal(made.notifyDuplicates, true)
  await p2flux(pay.impl).createPayment({ recipient: BASE, amount: '10.00' })
  assert.ok(!('notify_duplicates' in pay.calls[1]!.body!), 'not set: not sent')

  const link = api({ '/v1/links': [200, { kind: 'once', link: 'p2l1.x', manage: 'p2lm1.x', notify_duplicates: true }] })
  const l = await p2flux(link.impl).createPaymentLink({ kind: 'once', recipient: BASE, amount: '10.00', tronRecipient: TRON, notifyUrl: 'https://shop.example/hook', notifyDuplicates: true })
  assert.equal(link.calls[0]!.body!.notify_duplicates, true)
  assert.equal(l.notifyDuplicates, true)

  const tron = api({ 'tron:/v1/payments': [200, { network: 'tron', intent: tok('p2t2'), reference: REF, pay: {}, notify_duplicates: true }] })
  const t = await p2flux(tron.impl).createPayment({ recipient: TRON, amount: '10', notifyDuplicates: true })
  assert.ok(tron.calls[0]!.url.includes('/tron/v1/payments') && tron.calls[0]!.body!.notify_duplicates === true && t.notifyDuplicates === true)
})

// --- B: payment.duplicate is never a payment ---------------------------------------------------------------------

const dupEvent = (data: Record<string, unknown>) => ({ id: 'e1', type: 'payment.duplicate', created_at: 1, data })
const intent = tok('p2f1', { reference: REF })

test('payment.duplicate (Base intent, Tron duplicate): never confirmed; the duplicate as recover lists it', async () => {
  const { impl, calls } = api({ '/v1/payments/recover': [200, { found: true, ...dualVerify }] })
  const r = await p2flux(impl).handleNotification(dupEvent({ intent, reference: REF, network: 'tron', tx_hash: '0x' + TXID, received: '10.000000', received_units: '10000000', refund_reference: `tron:${TXID}`, paid: { network: 'base', tx_hash: BASE_TX, refund_reference: `base:${BASE_TX}` } }), { reference: REF })
  assert.equal(r.confirmed, false)
  assert.equal(r.reason, 'DUPLICATE_PAYMENT')
  assert.equal(r.dedupeKey, undefined, 'nothing to fulfil')
  assert.equal(r.duplicate?.refundReference, `tron:${TXID}`)
  assert.deepEqual(calls[0]!.body, { intent })
})

test('payment.duplicate: Tron master event (tx_id), not listed, listed-incomplete, and somebody else\'s order', async () => {
  const tintent = tok('p2t2', { reference: REF })
  const listed = api({ 'tron:/v1/payments/verify': [200, { valid: true, network: 'base', tx_hash: BASE_TX, reference: REF, refund_reference: `base:${BASE_TX}`, duplicates: [{ network: 'tron', tx_id: TXID, amount: '10', amount_units: '10000000', at: 3, refund_reference: `tron:${TXID}` }] }] })
  const a = await p2flux(listed.impl).handleNotification(dupEvent({ intent: tintent, reference: REF, network: 'tron', tx_id: TXID, refund_reference: `tron:${TXID}` }), { reference: REF })
  assert.ok(!a.confirmed && a.reason === 'DUPLICATE_PAYMENT' && a.duplicate?.txId === TXID)

  const absent = api({ '/v1/payments/recover': [200, { found: true, valid: true, tx_hash: BASE_TX, duplicates: [] }] })
  const b = await p2flux(absent.impl).handleNotification(dupEvent({ intent, reference: REF, network: 'tron', tx_hash: '0x' + TXID }), { reference: REF })
  assert.ok(!b.confirmed && b.reason === 'NOT_FOUND' && b.duplicate === undefined)

  const incomplete = api({ '/v1/payments/recover': [200, { found: true, valid: true, tx_hash: BASE_TX, duplicates: [], duplicates_incomplete: true }] })
  await assert.rejects(p2flux(incomplete.impl).handleNotification(dupEvent({ intent, reference: REF, network: 'tron', tx_hash: '0x' + TXID }), { reference: REF }), (e: unknown) => e instanceof P2FluxError && e.action === 'RETRY_LATER')

  const none = api()
  const c = await p2flux(none.impl).handleNotification(dupEvent({ intent, reference: REF, network: 'tron', tx_hash: '0x' + TXID }), { reference: '0x' + '22'.repeat(32) })
  assert.ok(!c.confirmed && c.reason === 'NOT_YOUR_ORDER' && none.calls.length === 0)
})

test('payment.duplicate of a link: never confirmed, a hint to reconcile; another link is not yours', async () => {
  const linkId = '0x' + '5a'.repeat(16)
  const { impl, calls } = api()
  const r = await p2flux(impl).handleNotification(dupEvent({ link_id: linkId, reference: linkId + '00'.repeat(16), network: 'base', tx_hash: BASE_TX, refund_reference: `base:${BASE_TX}`, paid: { network: 'tron', tx_hash: '0x' + TXID } }), { linkId })
  assert.ok(!r.confirmed && r.reason === 'DUPLICATE_PAYMENT' && /never fulfil/.test(r.detail ?? '') && calls.length === 0)
  const o = await p2flux(impl).handleNotification(dupEvent({ link_id: '0x' + '6b'.repeat(16), network: 'base', tx_hash: BASE_TX }), { linkId })
  assert.equal(o.reason, 'NOT_YOUR_ORDER')
})

// --- A/F: refunds by reference, one open refund ------------------------------------------------------------------

test('A: a Base intent refunded by refund reference - refund_reference sent, the Tron refund answer read', async () => {
  const ref = `tron:${TXID}`
  const { impl, calls } = api({
    '/v1/refunds/prepare': [200, { refund_token: 'p2trefund1.x', chain_id: 3448148188, token: 'TXYZ', merchant: TRON, payer: 'TPayer1111111111111111111111111111', original_amount: '10.000000', original_amount_units: '10000000', refund_amount: '4.000000', refund_amount_units: '4000000', expires_at: 9, network: 'tron', refund_reference: ref, merchant_ref: 'ORD-7', checkout_url: 'https://pay-test.p2flux.com/#/refund/p2trefund1.x', transfer: { from: TRON, contract: 'TXYZ', function: 'transfer(address,uint256)', to: 'TPayer', amount_units: '4000000' } }],
    '/v1/refunds/verify': [200, { status: 'REFUNDED', network: 'tron', refund_tx_hash: '0x' + 'cd'.repeat(32), refund_amount: '4.000000' }],
  })
  const client = p2flux(impl)
  const p = await client.prepareRefund({ intent: 'p2f1.x', refundReference: ref }, '4000000')
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/v1/refunds/prepare')
  assert.deepEqual(calls[0]!.body, { intent: 'p2f1.x', refund_reference: ref, amount: '4000000' })
  assert.ok(p.network === 'tron' && p.refundReference === ref && p.transfer?.amountUnits === '4000000' && p.checkoutUrl?.includes('p2trefund1.x'))

  const v = await client.verifyRefund({ intent: 'p2f1.x', refundReference: ref }, '4000000', 'cd'.repeat(32))
  assert.deepEqual(calls[1]!.body, { intent: 'p2f1.x', refund_reference: ref, refund_amount: '4000000', refund_tx_hash: '0x' + 'cd'.repeat(32) }, 'a bare Tron id gets the 0x the Base API needs')
  assert.ok(v.refunded && v.network === 'tron' && v.txId === 'cd'.repeat(32))

  // The old call shape is sent exactly as before.
  await client.prepareRefund({ intent: 'p2f1.x', txHash: BASE_TX }, '1')
  assert.deepEqual(calls[2]!.body, { intent: 'p2f1.x', tx_hash: BASE_TX, amount: '1' })
  await client.verifyRefund({ intent: 'p2f1.x', txHash: BASE_TX }, '1', 'ef'.repeat(32))
  assert.equal(calls[3]!.body!.refund_tx_hash, 'ef'.repeat(32), 'without a refund reference the hash is passed as given')
})

test('A: a Tron intent takes its own tron: reference as tx_id; a base: one is refused locally', async () => {
  const tintent = tok('p2t2')
  const { impl, calls } = api({ 'tron:/v1/refunds/prepare': [200, { network: 'tron', refund_token: 'p2trefund1.y', refund_amount_units: '1' }] })
  await p2flux(impl).prepareRefund({ intent: tintent, refundReference: `tron:${TXID}` }, '1')
  assert.deepEqual(calls[0]!.body, { intent: tintent, tx_id: TXID, amount: '1' })
  await assert.rejects(p2flux(impl).prepareRefund({ intent: tintent, refundReference: `base:${BASE_TX}` }, '1'), (e: unknown) => e instanceof P2FluxError && e.status === 'INVALID_REQUEST' && e.raw.reason === 'BASE_ONLY_OPTION')
  assert.equal(calls.length, 1)
})

test('F: REFUND_IN_PROGRESS is WAIT and its open refund is readable; the same amount answers the same token', async () => {
  const open = { error: 'REFUND_IN_PROGRESS', action: 'WAIT', reason: 'REFUND_EXECUTING', refund_amount_units: '2000000', expires_at: 1765801000, reserved: true }
  const { impl } = api({ '/v1/refunds/prepare': [409, open] })
  const err = await p2flux(impl).prepareRefund({ intent: 'p2f1.x', txHash: BASE_TX }, '3000000').catch((e: unknown) => e)
  assert.ok(err instanceof P2FluxError && err.status === 'REFUND_IN_PROGRESS' && err.action === 'WAIT')
  assert.deepEqual(refundInProgress(err), { reason: 'REFUND_EXECUTING', refundAmountUnits: '2000000', expiresAt: 1765801000, reserved: true, raw: open })
  assert.equal(refundInProgress(new P2FluxError('RPC_ERROR', 'RETRY_LATER', {})), null)
  assert.equal(refundInProgress(new Error('x')), null)

  const sent = { error: 'REFUND_IN_PROGRESS', action: 'WAIT', reason: 'REFUND_SENT_UNVERIFIED', refund_tx_id: TXID, refund_amount_units: '1', expires_at: 1, reserved: true, reconcile_after: 5 }
  const tron = api({ 'tron:/v1/refunds/prepare': [409, sent] })
  const t = await p2flux(tron.impl).prepareRefund({ intent: tok('p2t2'), txHash: TXID }, '2').catch((e: unknown) => e)
  assert.deepEqual(refundInProgress(t), { reason: 'REFUND_SENT_UNVERIFIED', refundAmountUnits: '1', expiresAt: 1, reserved: true, reconcileAfter: 5, refundTxId: TXID, raw: sent })

  const same = api({ '/v1/refunds/prepare': [200, { refund_token: 'p2r1.same', refund_amount_units: '2000000' }] })
  const a = await p2flux(same.impl).prepareRefund({ intent: 'p2f1.x', txHash: BASE_TX }, '2000000')
  const b = await p2flux(same.impl).prepareRefund({ intent: 'p2f1.x', txHash: BASE_TX }, '2000000')
  assert.equal(a.refundToken, b.refundToken)
})

test('F: REFUND_TRANSACTION_MISMATCH (not the prepared refund) is INVALID_REQUEST with the prepared amount in raw', async () => {
  const body = { error: 'REFUND_TRANSACTION_MISMATCH', action: 'INVALID_REQUEST', reason: 'NOT_A_PREPARED_REFUND', prepared_units: '2000000' }
  const { impl } = api({ 'tron:/v1/refunds/verify': [400, body] })
  const e = await p2flux(impl).verifyRefund({ intent: tok('p2t2'), txHash: TXID }, '3000000', 'cd'.repeat(32)).catch((x: unknown) => x)
  assert.ok(e instanceof P2FluxError && e.status === 'REFUND_TRANSACTION_MISMATCH' && e.action === 'INVALID_REQUEST' && e.raw.prepared_units === '2000000')
})

// --- C: final link payments --------------------------------------------------------------------------------------

test('C: link status payments on the other network carry final; payment.paid with an intent is verified as an intent', async () => {
  const manage = tok('p2lm1', { c: 84532 })
  const { impl } = api({ '/v1/links/status': [200, { kind: 'reusable', id: '0x01', chain_id: 84532, recipient: BASE, tron_recipient: TRON, amount: '5.00', state: 'open', payments: [{ network: 'tron', tx_id: TXID, reference: REF, paid_at: 2, final: true }, { network: 'base', tx_hash: BASE_TX, reference: REF, paid_at: 1 }] }] })
  const st = await p2flux(impl).paymentLinkStatus({ manage })
  assert.equal(st.payments?.[0]?.final, true)
  assert.ok(!('final' in st.payments![1]!), 'a Base payment of a Base link: as before')

  // A Base link paid on Tron: the event now names the Tron push intent (its payload's link = the Base link id).
  const linkId = '0x' + '5a'.repeat(16)
  const reference = linkId + '01'.repeat(16)
  const tintent = tok('p2t2', { reference, link: linkId })
  const v = api({ 'tron:/v1/payments/verify': [200, { valid: true, network: 'tron', tx_id: TXID, reference }] })
  const r = await p2flux(v.impl).handleNotification({ id: 'e', type: 'payment.paid', data: { network: 'tron', reference, link_id: linkId, intent: tintent, tx_hash: '0x' + TXID } }, { linkId })
  assert.equal(r.confirmed, true, JSON.stringify(r))
  const notYet = api({ 'tron:/v1/payments/verify': [200, { valid: false, code: 'PAYMENT_CONFIRMING', status: 'confirming' }] })
  await assert.rejects(p2flux(notYet.impl).handleNotification({ id: 'e', type: 'payment.paid', data: { network: 'tron', reference, link_id: linkId, intent: tintent, tx_hash: '0x' + TXID } }, { linkId }))
})

// --- D/H: a direct Tron setup is used once ----------------------------------------------------------------------

const setup = tok('p2tsetup1', { chain: 3448148188 })
const SUB = '0x' + 'cd'.repeat(32)
const FIRST = '0x' + 'ef'.repeat(32)

test('D: subscriptionBySetup - none, pending, subscribed with period 0; never a capability; Tron only', async () => {
  const states: Record<string, unknown>[] = [
    { network: 'tron', merchant_ref: 'order-77', merchant_ref_verified: true, setup_expires_at: 100, subscribed: false, state: 'none' },
    { network: 'tron', setup_expires_at: 100, subscribed: false, state: 'pending', subscription_id: SUB, first_charge: null },
    { network: 'tron', setup_expires_at: 100, subscribed: true, state: 'active', subscription_id: SUB, start: 50, next_charge_at: 2592050, first_charge: { tx_id: TXID, tx_hash: '0x' + TXID, amount: '10.000000', net: '9.800000', fee: '0.150000', fixed_fee: '0.050000', gas_reimbursement: '0' } },
  ]
  for (const answer of states) {
    const { impl, calls } = api({ 'tron:/v1/subscriptions/by-setup': [200, answer] })
    const r = await p2flux(impl).subscriptionBySetup(setup)
    assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/subscriptions/by-setup')
    assert.deepEqual(calls[0]!.body, { setup })
    assert.equal(r.state, answer.state)
    assert.equal(r.subscribed, answer.subscribed)
    assert.ok(!('subscription' in r))
    if (answer.state === 'none') assert.ok(r.merchantRef === 'order-77' && r.merchantRefVerified === true && r.setupExpiresAt === 100)
    if (answer.state === 'pending') assert.ok(r.subscriptionId === SUB && r.firstCharge === null)
    if (answer.state === 'active') assert.deepEqual(r.firstCharge, { txId: TXID, txHash: '0x' + TXID, amount: '10.000000', net: '9.800000', fee: '0.150000', fixedFee: '0.050000', gasReimbursement: '0' })
  }
  await assert.rejects(p2flux(api().impl).subscriptionBySetup('p2setup1.x'), TypeError)
})

test('Dual: subscriptionBySetup and redeliverSubscriptionCreated take the Base setup token of a dual setup, sent to the Tron API', async () => {
  const base = 'p2setup2.k1.' + Buffer.from(JSON.stringify({ c: 84532, tr: TRON })).toString('base64url') + '.mac'
  const by = api({ 'tron:/v1/subscriptions/by-setup': [200, { network: 'tron', setup_expires_at: 1, subscribed: false, state: 'none' }] })
  const r = await p2flux(by.impl).subscriptionBySetup(base)
  assert.equal(by.calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/subscriptions/by-setup')
  assert.deepEqual(by.calls[0]!.body, { setup: base })
  assert.deepEqual([r.network, r.state, r.subscribed], ['tron', 'none', false])
  const re = api({ 'tron:/v1/subscriptions/redeliver': [200, { network: 'tron', subscription_id: SUB, event_id: 'evt-2', queued: true }] })
  const q = await p2flux(re.impl).redeliverSubscriptionCreated(base)
  assert.equal(re.calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/subscriptions/redeliver')
  assert.deepEqual(re.calls[0]!.body, { setup: base })
  assert.equal(q.eventId, 'evt-2')
})

test('H: subscriptionBySetup names a duplicate and the duplicates; gasless period 0 carries only its tx', async () => {
  const { impl } = api({ 'tron:/v1/subscriptions/by-setup': [200, { network: 'tron', setup_expires_at: 1, subscribed: true, state: 'active', subscription_id: FIRST, first_charge: { tx_id: TXID, tx_hash: '0x' + TXID }, duplicates: [{ subscription_id: SUB, state: 'active', duplicate_of: FIRST, first_charge: { tx_id: 'cd'.repeat(32), tx_hash: '0x' + 'cd'.repeat(32) } }] }] })
  const r = await p2flux(impl).subscriptionBySetup(setup)
  assert.deepEqual(r.firstCharge, { txId: TXID, txHash: '0x' + TXID })
  assert.deepEqual(r.duplicates, [{ subscriptionId: SUB, state: 'active', duplicateOf: FIRST, firstCharge: { txId: 'cd'.repeat(32), txHash: '0x' + 'cd'.repeat(32) } }])
})

test('D: redeliverSubscriptionCreated - the same event queued; refusals keep the API action', async () => {
  const { impl, calls } = api({ 'tron:/v1/subscriptions/redeliver': [200, { network: 'tron', subscription_id: SUB, event_id: 'evt-1', queued: true }] })
  const r = await p2flux(impl).redeliverSubscriptionCreated(setup)
  assert.deepEqual(calls[0]!.body, { setup })
  assert.deepEqual([r.subscriptionId, r.eventId, r.queued, r.network], [SUB, 'evt-1', true, 'tron'])
  for (const [code, reason, status] of [['EXCHANGE_NOT_SELLER', 'MERCHANT_TOKEN_REQUIRED', 403], ['PERMISSION_NOT_FOUND', 'NOT_SUBSCRIBED', 404], ['INVALID_REQUEST', 'NO_NOTIFY_URL', 400]] as const) {
    const no = api({ 'tron:/v1/subscriptions/redeliver': [status, { error: code, action: 'INVALID_REQUEST', reason }] })
    const e = await p2flux(no.impl).redeliverSubscriptionCreated(setup).catch((x: unknown) => x)
    assert.ok(e instanceof P2FluxError && e.status === code && e.raw.reason === reason, code)
  }
  await assert.rejects(p2flux(api().impl).redeliverSubscriptionCreated('p2setup1.x'), TypeError)
})

test('H: SETUP_ALREADY_USED is INVALID_REQUEST with its reason; resolve names the subscription it made', async () => {
  const body = { error: 'SETUP_ALREADY_USED', action: 'INVALID_REQUEST', reason: 'SETUP_RESERVED', subscription_id: SUB, state: 'pending', retry_after: 30 }
  const { impl } = api({ 'tron:/v1/subscriptions/finalize': [409, body], 'tron:/v1/subscriptions/resolve': [200, { network: 'tron', contract: 'TC', recipient: TRON, amount: '10', amount_units: '10000000', period: 86400, used: { subscription_id: SUB, state: 'activated' } }] })
  const e = await p2flux(impl).tron.post('/v1/subscriptions/finalize', { setup }).catch((x: unknown) => x)
  assert.ok(e instanceof P2FluxError && e.status === 'SETUP_ALREADY_USED' && e.action === 'INVALID_REQUEST' && e.raw.reason === 'SETUP_RESERVED' && e.raw.retry_after === 30)
  const r = await p2flux(impl).resolveSubscription(setup)
  assert.deepEqual(r.used, { subscriptionId: SUB, state: 'activated' })
})

test('H: subscription.created with duplicate_of is not confirmed and hands over no capability', async () => {
  const salt = '0x' + '5a'.repeat(32)
  const cap = tok('p2ts1', { salt, amount: '10000000', period: 2592000 })
  const body = JSON.stringify({ id: 'e2', type: 'subscription.created', data: { network: 'tron', subscription: cap, subscription_id: SUB, payer: TRON, recipient: TRON, amount_units: '10000000', period: 2592000, duplicate_of: FIRST.toUpperCase().replace('0X', '0x') } })
  const { impl, calls } = api()
  const r = await p2flux(impl).handleSubscriptionCreated(body, signed(body), { salt, keys: KEYS, now: T })
  assert.equal(r.confirmed, false)
  assert.equal(r.reason, 'DUPLICATE_SETUP_USE')
  assert.deepEqual([r.subscriptionId, r.duplicateOf, r.payer, r.network], [SUB, FIRST, TRON, 'tron'])
  assert.equal(r.subscription, undefined, 'no capability for a duplicate')
  assert.equal(calls.length, 0)
  // Somebody else's setup is still refused first.
  const other = await p2flux(impl).handleSubscriptionCreated(body, signed(body), { salt: '0x' + '11'.repeat(32), keys: KEYS, now: T })
  assert.equal(other.reason, 'NOT_YOUR_SETUP')
})

test('H: charging a duplicate is STOP_SUBSCRIPTION with its reason and duplicateOf; registered names it', async () => {
  const cap = tok('p2ts1')
  const { impl } = api({
    'tron:/v1/charges': [400, { error: 'PERMISSION_REVOKED', action: 'STOP_SUBSCRIPTION', reason: 'DUPLICATE_SETUP_USE', subscription_id: SUB, duplicate_of: FIRST }],
    'tron:/v1/subscriptions/registered': [200, { network: 'tron', subscription_id: SUB, state: 'active', subscription: cap, duplicate_of: FIRST }],
  })
  const c = await p2flux(impl).charge(cap)
  assert.ok(!c.ok && c.status === 'PERMISSION_REVOKED' && c.action === 'STOP_SUBSCRIPTION' && c.reason === 'DUPLICATE_SETUP_USE' && c.duplicateOf === FIRST && !c.retryable)
  const reg = await p2flux(impl).subscriptionRegistered({ subscriptionId: SUB, network: 'tron' })
  assert.equal(reg.duplicateOf, FIRST)
})

// --- G: the not-found window ------------------------------------------------------------------------------------

test('G: PAYMENT_NOT_FOUND names the real window - not started (start by), open/closed (expires, watch until, received)', async () => {
  const tintent = tok('p2t2')
  const a = api({ 'tron:/v1/payments/verify': [200, { valid: false, code: 'PAYMENT_NOT_FOUND', status: 'none', window: 'not_started', start_by: 1765900000 }] })
  const v = await p2flux(a.impl).verifyPayment(tintent, '')
  assert.ok(!v.valid && v.window === 'not_started' && v.startBy === 1765900000 && v.expiresAt === undefined)
  const b = api({ 'tron:/v1/payments/verify': [200, { valid: false, code: 'PAYMENT_NOT_FOUND', status: 'underpaid', window: 'closed', expires_at: 10, watch_until: 20, received_units: '4000000' }] })
  const w = await p2flux(b.impl).verifyPayment(tintent, '')
  assert.ok(!w.valid && w.window === 'closed' && w.expiresAt === 10 && w.watchUntil === 20 && w.receivedUnits === '4000000')
  const r = await p2flux(b.impl).recoverPayment(tintent)
  assert.ok(!r.found && r.window === 'closed' && r.watchUntil === 20 && r.orderStatus === 'underpaid')
})

// --- senior round 2: Base H and the duplicate evidence (core c1f0460) -------------------------------------------

test('Base H: another wallet on a used setup is SETUP_ALREADY_USED / SETUP_USED_BY_OTHER_WALLET, sent to Base', async () => {
  const { impl, calls } = api({ 'base:/v1/subscriptions/finalize': [409, { error: 'SETUP_ALREADY_USED', action: 'INVALID_REQUEST', reason: 'SETUP_USED_BY_OTHER_WALLET' }] })
  const e = await p2flux(impl).finalizeSubscription('p2setup1.x', BASE, '0x' + '11'.repeat(65)).catch((x: unknown) => x)
  assert.ok(e instanceof P2FluxError && e.status === 'SETUP_ALREADY_USED' && e.action === 'INVALID_REQUEST' && e.raw.reason === 'SETUP_USED_BY_OTHER_WALLET', String(e))
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/v1/subscriptions/finalize')
})

const evidence = { original_subscription_id: FIRST, original_tx_id: TXID, duplicate_tx_id: 'cd'.repeat(32), merchant_received: '9.800000', refund_to: TRON, charges: 'blocked', evidence: 'complete' }
const evidenceRead = { originalSubscriptionId: FIRST, originalTxId: TXID, duplicateTxId: 'cd'.repeat(32), merchantReceived: '9.800000', refundTo: TRON, charges: 'blocked', evidence: 'complete' }

test('duplicate evidence: read on registered, by-setup duplicates and the created event; incomplete keeps nulls', async () => {
  const { impl } = api({
    'tron:/v1/subscriptions/registered': [200, { network: 'tron', subscription_id: SUB, state: 'active', duplicate_of: FIRST, duplicate: evidence }],
    'tron:/v1/subscriptions/by-setup': [200, { network: 'tron', setup_expires_at: 1, subscribed: true, state: 'active', subscription_id: FIRST, duplicates: [{ subscription_id: SUB, state: 'active', duplicate_of: FIRST, duplicate: { ...evidence, original_tx_id: null, merchant_received: null, evidence: 'incomplete' } }] }],
  })
  assert.deepEqual((await p2flux(impl).subscriptionRegistered({ subscriptionId: SUB, network: 'tron' })).duplicate, evidenceRead)
  const by = await p2flux(impl).subscriptionBySetup(setup)
  assert.deepEqual(by.duplicates?.[0]?.duplicate, { ...evidenceRead, originalTxId: null, merchantReceived: null, evidence: 'incomplete' })
  assert.equal(by.duplicate, undefined, 'the original has none')

  const salt = '0x' + '5a'.repeat(32)
  const cap = tok('p2ts1', { salt, amount: '10000000', period: 2592000 })
  const body = JSON.stringify({ id: 'e3', type: 'subscription.created', data: { network: 'tron', subscription: cap, subscription_id: SUB, payer: TRON, duplicate_of: FIRST, duplicate: evidence } })
  const r = await p2flux(api().impl).handleSubscriptionCreated(body, signed(body), { salt, keys: KEYS, now: T })
  assert.ok(!r.confirmed && r.reason === 'DUPLICATE_SETUP_USE' && r.subscription === undefined)
  assert.deepEqual(r.duplicate, evidenceRead)
})
