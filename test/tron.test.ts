/**
 * USDT on Tron through the same client: which API each call goes to, the exact wire fields the Tron API
 * (P2Flux/core apps/api-tron) takes, and the answers read back into the existing result shapes.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPrivateKey, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createP2Flux, normalizeWebhookEvent, P2FluxError, tronMerchantTokenMessage } from '../src/index.js'

const TRON = 'TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7'
const BASE = '0x' + '33'.repeat(20)
const TXID = 'ab'.repeat(32)
const NILE = 3448148188

/** A token in the API's shape `<prefix>.<kid>.<base64url(json)>.<mac>`; the SDK only reads the json. */
const tok = (prefix: string, payload: Record<string, unknown> = {}) =>
  `${prefix}.k1.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${'cd'.repeat(32)}`

type Call = { url: string; method: string; body: Record<string, unknown> | undefined }
/** A fetch answering per path (status, body); records every call. */
const api = (answers: Record<string, [number, Record<string, unknown>]> = {}) => {
  const calls: Call[] = []
  const impl = (async (url: string, init: { method: string; body?: string }) => {
    calls.push({ url: String(url), method: init.method, body: init.body === undefined ? undefined : JSON.parse(init.body) })
    /* Keys without /tron answer either API; a key starting with 'tron:' or 'base:' answers only that API, so a
     * call that went to the wrong API gets the default empty answer. */
    const path = new URL(String(url)).pathname
    const side = path.startsWith('/tron/') ? 'tron:' : 'base:'
    const bare = path.replace(/^\/tron/, '')
    const [status, body] = answers[side + bare] ?? answers[bare] ?? [200, {}]
    return { status, json: async () => body } as never
  }) as unknown as typeof fetch
  return { impl, calls }
}
const p2flux = (impl: typeof fetch, apiUrl = 'https://api-test.p2flux.com', tronApiUrl?: string) =>
  createP2Flux({ apiUrl, fetch: impl, ...(tronApiUrl ? { tronApiUrl } : {}) })

test('a T recipient goes to the Tron API; a Base recipient with tronRecipient stays on Base', async () => {
  const intent = tok('p2t2', { reference: '0x' + '11'.repeat(32) })
  const { impl, calls } = api({
    '/v1/payments': [200, { network: 'tron', intent, reference: '0x' + '11'.repeat(32), amount: '5.000000', expires_at: 9, pay: { network: 'tron', chain_id: NILE, token: 'TXYZ', to: TRON, recipient: TRON, amount: '5.000000', amount_units: '5000000', push: true }, fees: { payment_fee_units: '50000', fixed_fee_units: '0', merchant_net_units: '4950000' }, checkout_url: 'https://pay-test.p2flux.com/#/pay/' + intent }],
  })
  const made = await p2flux(impl).createPayment({ recipient: TRON, amount: '5.00', merchantRef: 'INV-1' })
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/payments')
  assert.deepEqual(calls[0]!.body, { recipient: TRON, amount: '5.00', merchant_ref: 'INV-1' })
  assert.equal(made.network, 'tron')
  assert.equal(made.intent, intent)
  assert.equal(made.pay.recipient, TRON)
  assert.equal(made.pay.reference, '0x' + '11'.repeat(32))
  assert.equal(made.fees?.fixedNetworkFeeUnits, '0')
  assert.equal(made.checkoutUrl, 'https://pay-test.p2flux.com/#/pay/' + intent)

  const dual = api({ '/v1/payments': [200, { intent: 'p2f1.x', reference: '0x1', amount: '5.00', pay: {}, tron_recipient: TRON }] })
  const both = await p2flux(dual.impl).createPayment({ recipient: BASE, amount: '5.00', tronRecipient: TRON })
  assert.equal(dual.calls[0]!.url, 'https://api-test.p2flux.com/v1/payments')
  assert.deepEqual(dual.calls[0]!.body, { recipient: BASE, amount: '5.00', tron_recipient: TRON })
  assert.equal(both.network, 'base')
  assert.equal(both.tronRecipient, TRON)
})

test('the Tron API: <apiUrl>/tron on P2Flux hosts, tronApiUrl elsewhere, else TRON_NOT_CONFIGURED', async () => {
  const live = api()
  await p2flux(live.impl, 'https://api.p2flux.com/').createPayment({ recipient: TRON, amount: '1' })
  assert.equal(live.calls[0]!.url, 'https://api.p2flux.com/tron/v1/payments')

  const own = api()
  await p2flux(own.impl, 'https://pay.shop.example', 'https://tron.shop.example/').createPayment({ recipient: TRON, amount: '1' })
  assert.equal(own.calls[0]!.url, 'https://tron.shop.example/v1/payments')

  const none = api()
  const client = p2flux(none.impl, 'https://pay.shop.example')
  await assert.rejects(client.createPayment({ recipient: TRON, amount: '1' }), (e: unknown) => e instanceof P2FluxError && e.status === 'TRON_NOT_CONFIGURED' && e.action === 'INVALID_REQUEST')
  // charge() never throws: the same code comes back as a result.
  const charged = await client.charge(tok('p2ts1'))
  assert.equal(charged.status, 'TRON_NOT_CONFIGURED')
  assert.equal(charged.action, 'INVALID_REQUEST')
  assert.equal(none.calls.length, 0)
  // Base calls are untouched by it.
  await client.createPayment({ recipient: BASE, amount: '1' })
  assert.equal(none.calls[0]!.url, 'https://pay.shop.example/v1/payments')
})

test('verifyPayment on Tron: tx_id without 0x, optional; the answer in the verification shape', async () => {
  const intent = tok('p2t2')
  const { impl, calls } = api({
    '/v1/payments/verify': [200, { valid: true, network: 'tron', status: 'paid', tx_id: TXID, tx_ids: [TXID], reference: '0x11', amount: '5.000000', paid: '5.000000', payer: TRON, paid_at: 77, late: false, accounting: { gross_units: '5000000' }, screening: 'clear', merchant_ref: 'INV-1' }],
  })
  const v = await p2flux(impl).verifyPayment(intent, '0x' + TXID)
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/payments/verify')
  assert.deepEqual(calls[0]!.body, { intent, tx_id: TXID })
  assert.ok(v.valid)
  assert.equal(v.txHash, '0x' + TXID, 'the Base-shaped hash field still works')
  assert.equal(v.txId, TXID)
  assert.equal(v.network, 'tron')
  assert.equal(v.status, 'paid')
  assert.equal(v.payer, TRON)
  assert.equal(v.paidAt, 77)
  assert.equal(v.accounting, undefined, 'Tron accounting stays in raw (other fields)')
  assert.equal(v.merchantRef, 'INV-1')

  await p2flux(impl).verifyPayment(intent, '')
  assert.deepEqual(calls[1]!.body, { intent }, 'no transaction id: the API searches')

  const late = api({ '/v1/payments/verify': [200, { valid: false, code: 'PAYMENT_NOT_FOUND', status: 'late' }] })
  const nv = await p2flux(late.impl).verifyPayment(intent, '')
  assert.equal(nv.valid, false)
  assert.ok(!nv.valid && nv.code === 'PAYMENT_NOT_FOUND' && nv.status === 'late' && nv.network === 'tron' && nv.action === 'RETRY_LATER')
})

test('Base verify of a dual order paid on Tron passes the network through', async () => {
  const { impl } = api({ '/v1/payments/verify': [200, { valid: true, network: 'tron', tx_hash: '0x' + TXID, reference: '0x11' }] })
  const v = await p2flux(impl).verifyPayment('p2f1.x', '0x' + TXID)
  assert.ok(v.valid && v.network === 'tron' && v.txId === TXID && v.txHash === '0x' + TXID)
  const base = api({ '/v1/payments/verify': [200, { valid: true, tx_hash: '0x' + TXID }] })
  const b = await p2flux(base.impl).verifyPayment('p2f1.x', '0x' + TXID)
  assert.ok(b.valid && b.network === 'base' && b.txId === '0x' + TXID)
})

test('recoverPayment on Tron is a verify without a transaction id', async () => {
  const intent = tok('p2t2')
  const paid = api({ '/v1/payments/verify': [200, { valid: true, network: 'tron', tx_id: TXID, amount: '5.000000' }] })
  const r = await p2flux(paid.impl).recoverPayment(intent)
  assert.deepEqual(paid.calls[0]!.body, { intent })
  assert.equal(paid.calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/payments/verify')
  assert.ok(r.found && r.valid && r.txHash === '0x' + TXID && r.txId === TXID && r.network === 'tron' && r.action === 'SUCCESS')
  const not = api({ '/v1/payments/verify': [200, { valid: false, code: 'PAYMENT_NOT_FOUND', status: 'none' }] })
  const n = await p2flux(not.impl).recoverPayment(intent)
  assert.ok(!n.found && !n.valid && n.status === 'PAYMENT_NOT_FOUND' && n.action === 'RETRY_LATER')
})

test('Tron subscriptions: setup in setupToken, salt from the setup; charge, status and registration on Tron', async () => {
  const salt = '0x' + '5a'.repeat(32)
  const setup = tok('p2tsetup1', { chain: NILE, salt, amount: '10000000', period: 2592000 })
  const cap = tok('p2ts1', { salt })
  const { impl, calls } = api({
    '/v1/subscriptions': [200, { network: 'tron', setup, amount: '10.000000', period: 2592000, expires_at: 9, notify_url: 'https://s.example/h' }],
    '/v1/charges': [200, { status: 'CHARGED', ok: true, action: 'SUCCESS', network: 'tron', subscription_id: '0xid', period_index: 1, period_start: '2027-01-01T00:00:00.000Z', period_end: '2027-01-31T00:00:00.000Z', next_period_at: '2027-01-31T00:00:00.000Z', tx_id: TXID, tx_hash: '0x' + TXID, amount: '10.000000', gas_reimbursement: '0.420000', net: '9.800000', fee: '0.150000', fixed_fee: '0.050000' }],
    '/v1/subscriptions/status': [200, { network: 'tron', subscription_id: '0xid', recipient: TRON, period: 2592000, revoked: false, ended: false, current_period: 2, last_charged_period: 2, due: false, next_charge_at: 1800000000, allowance_ok: true, balance_ok: false }],
    '/v1/subscriptions/registered': [200, { network: 'tron', subscription_id: '0xid', state: 'active', subscription: cap, next_charge_at: 5 }],
  })
  const client = p2flux(impl)
  const s = await client.createSubscription({ recipient: TRON, amount: '10', period: 2592000, notifyUrl: 'https://s.example/h' })
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/subscriptions')
  assert.deepEqual(calls[0]!.body, { recipient: TRON, amount: '10', period: 2592000, notify_url: 'https://s.example/h' })
  assert.equal(s.setupToken, setup)
  assert.equal(s.salt, salt)
  assert.equal(s.chainId, NILE)
  assert.equal(s.network, 'tron')
  // The recurring contract comes from Tron capabilities (asked once): set aside so the indexes below are the calls.
  assert.equal(calls.splice(1, 1)[0]!.url, 'https://api-test.p2flux.com/tron/v1/capabilities')
  assert.equal(client.checkoutLink('subscribe', s.setupToken), `https://pay-test.p2flux.com/#/subscribe/${setup}`)

  const c = await client.charge(cap)
  assert.equal(calls[1]!.url, 'https://api-test.p2flux.com/tron/v1/charges')
  assert.deepEqual(calls[1]!.body, { subscription: cap })
  assert.ok(c.ok && c.status === 'CHARGED' && c.txHash === '0x' + TXID && c.txId === TXID && c.network === 'tron')
  assert.deepEqual([c.net, c.fee, c.fixedFee, c.gasReimbursement, c.periodStart, c.periodEnd], ['9.800000', '0.150000', '0.050000', '0.420000', '2027-01-01T00:00:00.000Z', '2027-01-31T00:00:00.000Z'])

  const st = await client.status(cap)
  assert.ok(st.active && !st.due && st.chargedThisPeriod && st.periodIndex === 2 && st.allowanceOk === true && st.balanceOk === false)
  assert.equal(st.nextPeriodAt, new Date(1800000000 * 1000).toISOString())
  // Period 2 of a subscription whose next charge (period 3) is at 1800000000.
  assert.equal(st.periodStart, new Date((1800000000 - 2592000) * 1000).toISOString())
  assert.equal(st.periodEnd, new Date(1800000000 * 1000).toISOString())
  assert.equal(st.network, 'tron')

  const reg = await client.subscriptionRegistered({ subscriptionId: '0xid', network: 'tron' })
  assert.deepEqual(calls.at(-1)!.body, { subscription_id: '0xid' })
  assert.ok(reg.state === 'active' && reg.subscription === cap && reg.nextChargeAt === 5)
  await assert.rejects(client.subscriptionRegistered({ subscriptionId: '0xid', network: 'base' as never }), TypeError)
})

test('a Tron charge refusal is a result with the API action; a code the SDK lacks keeps the API action', async () => {
  const high = api({ '/v1/charges': [503, { error: 'NETWORK_FEE_HIGH', action: 'RETRY_LATER' }] })
  const r = await p2flux(high.impl).charge(tok('p2ts1'))
  assert.ok(!r.ok && r.status === 'NETWORK_FEE_HIGH' && r.action === 'RETRY_LATER' && r.retryable && r.network === 'tron')
  const odd = api({ '/v1/x': [409, { error: 'SOMETHING_NEW', action: 'CUSTOMER_ACTION_REQUIRED' }] })
  await assert.rejects(p2flux(odd.impl).tron.post('/v1/x', { a: 1 }), (e: unknown) => e instanceof P2FluxError && e.status === ('SOMETHING_NEW' as never) && e.action === 'CUSTOMER_ACTION_REQUIRED')
  assert.equal(odd.calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/x')
})

test('payment links: a T recipient creates on Tron; link and manage tokens route by their chain id', async () => {
  const tronLink = tok('p2l1', { c: NILE, k: 'o' })
  const tronManage = tok('p2lm1', { c: NILE, k: 'o' })
  const baseManage = tok('p2lm1', { c: 8453, k: 'o' })
  const { impl, calls } = api({
    '/v1/links': [200, { network: 'tron', kind: 'once', id: '0x01', chain_id: NILE, recipient: TRON, amount: '5.000000', amount_units: '5000000', created_at: 1, expires_at: 2, link: tronLink, manage: tronManage }],
    '/v1/links/status': [200, { network: 'tron', kind: 'once', id: '0x01', chain_id: NILE, recipient: TRON, amount: '5.000000', amount_units: '5000000', created_at: 1, expires_at: 2, state: 'open', paid: true, payment: { tx_id: TXID, payer: TRON, paid: '5.000000', paid_units: '5000000', paid_at: 3, reference: '0x11', late: false } }],
  })
  const client = p2flux(impl)
  const link = await client.createPaymentLink({ kind: 'once', recipient: TRON, amount: '5.00' })
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/links')
  assert.deepEqual(calls[0]!.body, { kind: 'once', recipient: TRON, amount: '5.00' })
  assert.equal(link.network, 'tron')
  assert.equal(client.checkoutLink('link', link.link), `https://pay-test.p2flux.com/#/link/${tronLink}`)

  const st = await client.paymentLinkStatus({ manage: tronManage })
  assert.equal(calls[1]!.url, 'https://api-test.p2flux.com/tron/v1/links/status')
  assert.deepEqual(st.payment, { txHash: '0x' + TXID, blockNumber: undefined, reference: '0x11', amountUnits: '5000000', payer: TRON, timestamp: 3, txId: TXID })

  await client.collectPaymentLink(tronManage, '0xid')
  await client.stopPaymentLink(tronManage, '0xid')
  assert.deepEqual(calls.slice(2).map((c) => c.url), ['https://api-test.p2flux.com/tron/v1/links/collect', 'https://api-test.p2flux.com/tron/v1/links/stop'])

  await client.paymentLinkStatus({ manage: baseManage })
  assert.equal(calls.at(-1)!.url, 'https://api-test.p2flux.com/v1/links/status')

  const dual = api({ '/v1/links': [200, { kind: 'once', chain_id: 8453, tron_recipient: TRON }] })
  const d = await p2flux(dual.impl).createPaymentLink({ kind: 'once', recipient: BASE, amount: '5.00', tronRecipient: TRON })
  assert.deepEqual(dual.calls[0]!.body, { kind: 'once', recipient: BASE, amount: '5.00', tron_recipient: TRON })
  assert.ok(d.network === 'base' && d.tronRecipient === TRON)
})

test('Tron refunds: intent or manage with tx_id; the transfer to sign; CONFIRMING is waiting, not an error', async () => {
  const intent = tok('p2t2')
  const { impl, calls } = api({
    '/v1/refunds/prepare': [200, { network: 'tron', refund_token: 'p2trefund1.x', chain_id: NILE, token: 'TXYZ', merchant: TRON, payer: 'TPayer', original_amount: '5.000000', original_amount_units: '5000000', refunded_units: '0', refund_amount: '5.000000', refund_amount_units: '5000000', expires_at: 9, transfer: { from: TRON, contract: 'TXYZ', function: 'transfer(address,uint256)', to: 'TPayer', amount_units: '5000000' }, checkout_url: 'https://pay-test.p2flux.com/#/refund/p2trefund1.x' }],
    '/v1/refunds/verify': [200, { network: 'tron', status: 'CONFIRMING', state: 'confirming', refund_tx_id: 'ef'.repeat(32), retry_after: 10 }],
  })
  const client = p2flux(impl)
  const prep = await client.prepareRefund({ intent, txHash: '0x' + TXID }, '5000000')
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/refunds/prepare')
  assert.deepEqual(calls[0]!.body, { intent, tx_id: TXID, amount: '5000000' })
  assert.deepEqual(prep.transfer, { from: TRON, contract: 'TXYZ', function: 'transfer(address,uint256)', to: 'TPayer', amountUnits: '5000000' })
  assert.ok(prep.network === 'tron' && prep.refundedUnits === '0' && prep.checkoutUrl!.endsWith('p2trefund1.x'))

  const v = await client.verifyRefund({ intent, txHash: TXID }, '5000000', 'ef'.repeat(32))
  assert.deepEqual(calls[1]!.body, { intent, tx_id: TXID, refund_amount: '5000000', refund_tx_id: 'ef'.repeat(32) })
  assert.ok(!v.refunded && v.confirming && v.status === 'REFUND_CONFIRMING' && v.action === 'WAIT')
  assert.ok(v.txHash === '0x' + 'ef'.repeat(32) && v.txId === 'ef'.repeat(32))

  const done = api({ '/v1/refunds/verify': [200, { network: 'tron', status: 'REFUNDED', refund_tx_id: 'ef'.repeat(32), refund_amount: '5.000000', refunded_units: '5000000', refund_state: 'refunded' }] })
  const manage = tok('p2lm1', { c: NILE })
  const r = await p2flux(done.impl).verifyRefund({ manage, txHash: TXID }, '5000000', 'ef'.repeat(32))
  assert.deepEqual(done.calls[0]!.body, { manage, tx_id: TXID, refund_amount: '5000000', refund_tx_id: 'ef'.repeat(32) })
  assert.ok(r.refunded && r.refundState === 'refunded' && r.refundedUnits === '5000000' && r.amount === '5.000000')

  const seller = api({ '/v1/refunds/prepare': [403, { error: 'EXCHANGE_NOT_SELLER', action: 'INVALID_REQUEST', reason: 'MERCHANT_TOKEN_REQUIRED' }] })
  await assert.rejects(p2flux(seller.impl).prepareRefund({ intent, txHash: TXID }, '1'), (e: unknown) => e instanceof P2FluxError && e.status === 'EXCHANGE_NOT_SELLER' && e.action === 'INVALID_REQUEST')
})

test('webhook history, merchant token and capabilities go to the Tron API for Tron', async () => {
  const intent = tok('p2t2')
  const { impl, calls } = api({
    '/v1/merchant-token': [200, { network: 'tron', merchant_token: 'p2m1.x', wallet: TRON, expires_at: 5 }],
    // As GET https://api-test.p2flux.com/tron/v1/capabilities answers (15 Dec 2026), trimmed.
    '/v1/capabilities': [200, { network: 'tron', chain_id: NILE, token: { symbol: 'USDT', decimals: 6 }, webhook_signing_keys: [{ kid: 'k', alg: 'Ed25519', public_key: 'pk' }], operations: { coin_change: { enabled: true }, one_time_payment: { flow: 'push', fixed_fee_units: '0', gasfree: true }, refund: { settlement: 'merchant_wallet' }, subscription: { contract: 'TUWg' } } }],
  })
  const client = p2flux(impl)
  await client.webhookDeliveries({ intent })
  await client.redeliverWebhook({ intent }, '0xe')
  const t = await client.createMerchantToken({ wallet: TRON, signature: '0x01', issuedAt: 5 })
  const caps = await client.capabilities({ network: 'tron' })
  assert.deepEqual(calls.map((c) => [c.url.replace('https://api-test.p2flux.com', ''), c.method]), [
    ['/tron/v1/webhooks/deliveries', 'POST'],
    ['/tron/v1/webhooks/redeliver', 'POST'],
    ['/tron/v1/merchant-token', 'POST'],
    ['/tron/v1/capabilities', 'GET'],
  ])
  assert.equal(calls[3]!.body, undefined, 'the Tron API answers GET only')
  assert.equal(t.merchantToken, 'p2m1.x')
  assert.ok(caps.supported && caps.chainId === NILE && caps.network === 'tron' && caps.webhookSigningKeys?.[0]?.kid === 'k')
  assert.deepEqual(caps.tokens, [{
    address: '', symbol: 'USDT', decimals: 6, gasPaymentModes: ['native'], fixedNetworkFeeUnits: '0',
    operations: { one_time_payment: true, subscription: true, refund: true, coin_change: true, gasfree: true },
    sponsorContracts: {}, zeroNativeRevoke: false,
  }])

  assert.equal(
    tronMerchantTokenMessage(NILE, TRON, 1700000000, 'https://api-test.p2flux.com/tron'),
    `P2Flux merchant token\n\nThis signature only raises your P2Flux API limits. It moves no funds and approves nothing.\n\nWallet: ${TRON}\nAPI: https://api-test.p2flux.com\nChain ID: ${NILE}\nIssued at: 1700000000`,
  )
})

test('normalizeWebhookEvent: one shape for both networks', () => {
  assert.deepEqual(normalizeWebhookEvent({ id: 'e', created_at: 7, type: 'payment.paid', data: { network: 'tron', tx_id: TXID, reference: '0x1' } }), { network: 'tron', tx_id: TXID, reference: '0x1', type: 'payment.paid', txId: TXID, eventId: 'e', createdAt: 7 })
  assert.deepEqual(normalizeWebhookEvent({ type: 'payment.paid', data: { tx_hash: '0xab' } }), { tx_hash: '0xab', type: 'payment.paid', network: 'base', txId: '0xab' })
  assert.deepEqual(normalizeWebhookEvent({ type: 'payment.paid', data: { network: 'tron', tx_hash: '0x' + TXID } }).txId, TXID, 'a Base answer about a Tron payment: the Tron id')
  assert.deepEqual(normalizeWebhookEvent({}), { type: '', network: 'base' })
})

// --- signed events (the API's test vector key, as in webhook-signature.test.ts) ----------------------------
const KID = '790901b82a89fe50'
const KEYS = { [KID]: 'DXVQdU4IAKXSN-71gmA1dmubPloVhoqUCrKJlYeI47A' }
const T = 1_800_000_000
const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 0x5a)]), format: 'der', type: 'pkcs8' })
const signed = (body: string) => `t=${T},kid=${KID},v1=${sign(null, Buffer.from(`${T}.${body}`), privateKey).toString('base64url')}`

test('handleSubscriptionCreated: a Tron event is tied to its setup by the salt inside the capability', async () => {
  const salt = '0x' + '5a'.repeat(32)
  const cap = tok('p2ts1', { salt, amount: '10000000', period: 2592000 })
  const event = (subscription: string) =>
    JSON.stringify({ id: '0x' + '77'.repeat(32), type: 'subscription.created', data: { network: 'tron', subscription, subscription_id: '0x' + 'CD'.repeat(32), payer: TRON, recipient: TRON, amount_units: '10000000', period: 2592000 } })
  const { impl, calls } = api({ '/v1/subscriptions/status': [200, { network: 'tron', subscription_id: '0xcd', recipient: TRON }] })
  const client = p2flux(impl)
  const body = event(cap)
  const r = await client.handleSubscriptionCreated(body, signed(body), { salt, recipient: TRON, amountUnits: '10000000', period: 2592000, keys: KEYS, now: T })
  assert.equal(r.confirmed, true, JSON.stringify(r))
  assert.ok(r.subscription === cap && r.payer === TRON && r.network === 'tron' && r.dedupeKey === '0x' + 'cd'.repeat(32))
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/subscriptions/status')

  const other = event(tok('p2ts1', { salt: '0x' + '11'.repeat(32), amount: '10000000', period: 2592000 }))
  assert.equal((await client.handleSubscriptionCreated(other, signed(other), { salt, keys: KEYS, now: T })).reason, 'NOT_YOUR_SETUP')
  assert.equal(calls.length, 1, 'somebody else\'s setup costs no API call')
  assert.equal((await client.handleSubscriptionCreated(body, signed(body), { salt, amountUnits: '1', keys: KEYS, now: T })).reason, 'TERMS_MISMATCH')
})

test('handleNotification: a Tron payment.paid (tx_id) is confirmed through the Tron verify', async () => {
  const reference = '0x' + '11'.repeat(32)
  const intent = tok('p2t2', { reference })
  const { impl, calls } = api({ '/v1/payments/verify': [200, { valid: true, network: 'tron', status: 'paid', tx_id: TXID, reference }] })
  const r = await p2flux(impl).handleNotification({ id: 'e', type: 'payment.paid', data: { network: 'tron', intent, reference, tx_id: TXID } }, { reference })
  assert.equal(r.confirmed, true, JSON.stringify(r))
  assert.equal(r.dedupeKey, `${reference}:0x${TXID}`)
  assert.deepEqual(calls[0]!.body, { intent, tx_id: TXID })
})

test('handleSubscriptionCreated: a hex salt is only for a Tron event; a Base event throws as before', async () => {
  const hex = '0x' + '5a'.repeat(32)
  const baseEvent = JSON.stringify({ id: 'e', type: 'subscription.created', data: { subscription: 'p2s2.k1.abc.mac', subscription_id: '0x' + 'cd'.repeat(32), salt: '1' } })
  const { impl, calls } = api()
  await assert.rejects(p2flux(impl).handleSubscriptionCreated(baseEvent, signed(baseEvent), { salt: hex, keys: KEYS, now: T }), TypeError)
  await assert.rejects(p2flux(impl).handleSubscriptionCreated('not json', 'x', { salt: hex }), TypeError)
  const tronEvent = JSON.stringify({ id: 'e', type: 'subscription.created', data: { network: 'tron', subscription: tok('p2ts1', { salt: '0x' + '11'.repeat(32) }), subscription_id: '0x' + 'cd'.repeat(32) } })
  assert.equal((await p2flux(impl).handleSubscriptionCreated(tronEvent, signed(tronEvent), { salt: hex, keys: KEYS, now: T })).reason, 'NOT_YOUR_SETUP')
  assert.equal(calls.length, 0)
})

test('Base-only options on a Tron call are refused locally, naming them, before any request', async () => {
  const { impl, calls } = api()
  const client = p2flux(impl)
  const refused = (names: string[]) => (e: unknown) =>
    e instanceof P2FluxError && e.status === 'INVALID_REQUEST' && e.action === 'INVALID_REQUEST' && JSON.stringify(e.raw.options) === JSON.stringify(names) && String(e.raw.detail).includes(names[0]!)
  await assert.rejects(client.createPayment({ recipient: TRON, amount: '1', gasPaymentMode: 'payment_token', contractVersion: 2, privatePayment: 'hinkal', exchange: true }), refused(['gasPaymentMode', 'contractVersion', 'privatePayment', 'exchange']))
  await assert.rejects(client.createPayment({ recipient: TRON, amount: '1', confirmation: 'fast' }), refused(['confirmation']))
  await assert.rejects(client.createSubscription({ recipient: TRON, amount: '10', period: 86400, allowance: 'unlimited', returnUrl: 'https://s.example' }), refused(['allowance', 'returnUrl']))
  await assert.rejects(client.createPaymentLink({ kind: 'once', recipient: TRON, amount: '5', privatePayment: 'hinkal' }), refused(['privatePayment']))
  await assert.rejects(client.resolvePayment(tok('p2t2'), { sponsored: true }), refused(['sponsored']))
  await assert.rejects(client.verifyPayment(tok('p2t2'), TXID, 'receipt'), refused(['settlementReceipt']))
  await assert.rejects(client.prepareRefund({ subscription: tok('p2ts1'), txHash: '0x' + TXID }, '1'), refused(['subscription']))
  assert.equal(calls.length, 0, 'nothing was sent')
  // A charge's merchantRef is a label, not an option: not sent to Tron (its /v1/charges takes the capability only).
  const cap = tok('p2ts1')
  await client.charge(cap, { merchantRef: 'INV-1' })
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/charges')
  assert.deepEqual(calls[0]!.body, { subscription: cap })
})

/** An answer captured from https://api-test.p2flux.com/tron on 15 Dec 2026 (test/fixtures/tron). */
const fx = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/tron/${name}.json`, import.meta.url), 'utf8')) as { status: number; body: Record<string, unknown> }
const answer = (name: string): [number, Record<string, unknown>] => [fx(name).status, fx(name).body]
const payloadOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[2]!, 'base64url').toString()) as Record<string, unknown>

test('handleNotification with expect.linkId: a Tron link payment is matched by the link id inside its intent', async () => {
  const opened = fx('link-open').body
  const intent = opened.intent as string
  const reference = opened.reference as string
  const linkId = opened.id as string
  assert.equal(payloadOf(intent).link, linkId, 'the real intent names its link')
  assert.ok(!reference.startsWith(linkId), 'and its reference is random, not prefixed by the link id')
  const verify = { valid: true, network: 'tron', status: 'paid', tx_id: TXID, tx_ids: [TXID], reference, amount: '5.000000', paid: '5.000000', payer: TRON, paid_at: 77, late: false }
  const { impl, calls } = api({ 'tron:/v1/payments/verify': [200, verify] })
  const note = { id: 'e', type: 'payment.paid', data: { network: 'tron', intent, reference, tx_id: TXID, link: linkId } }
  const r = await p2flux(impl).handleNotification(note, { linkId })
  assert.equal(r.confirmed, true, JSON.stringify(r))
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/payments/verify')

  const other = await p2flux(impl).handleNotification(note, { linkId: '0x' + '00'.repeat(16) })
  assert.ok(!other.confirmed && other.reason === 'NOT_YOUR_ORDER')
  assert.equal(calls.length, 1, 'another link costs no API call')
  // The API verified the intent but names another reference: not trusted.
  const moved = api({ 'tron:/v1/payments/verify': [200, { ...verify, reference: '0x' + '22'.repeat(32) }] })
  const m = await p2flux(moved.impl).handleNotification(note, { linkId })
  assert.ok(!m.confirmed && m.reason === 'NOT_YOUR_ORDER')
})

test('the Tron routes added in review 1, with answers captured from api-test', async () => {
  const setup = fx('subscription-create').body.setup as string
  const link = fx('link-create').body.link as string
  const { impl, calls } = api({
    'tron:/v1/subscriptions': answer('subscription-create'),
    'tron:/v1/capabilities': answer('capabilities'),
    'tron:/v1/subscriptions/resolve': answer('subscription-resolve-payer'),
    'tron:/v1/links/open': answer('link-open'),
    'tron:/v1/refunds/resolve': answer('refund-resolve-bad'),
    'tron:/v1/payments/push/status': answer('payment-push-status'),
    'tron:/v1/payments/push/start': answer('payment-push-start-off'),
    'tron:/v1/push/exchange/status': answer('exchange-seller-status'),
    // As revokeCall (apps/api-tron/src/subscriptions.ts, e209537) answers; needs a live capability to capture.
    'tron:/v1/subscriptions/revoke/prepare': [200, { network: 'tron', contract: 'TUWgPz7ccfBYyP6pEKx8AUFuXNbSm5sYkK', function: 'revoke((address,address,address,uint256,uint48,uint48,uint48,bytes32,uint256))', data: '0xabcdef', payer: 'TPayer', recipient: TRON, auth: {} }],
  })
  const client = p2flux(impl)

  const made = await client.createSubscription({ recipient: 'TLv21jYBqiSbtfe5N1hhUvtcdV3yojvTRr', amount: '10.00', period: 2592000 })
  assert.equal(made.contract, 'TUWgPz7ccfBYyP6pEKx8AUFuXNbSm5sYkK', 'the recurring contract, from capabilities')
  await client.createSubscription({ recipient: 'TLv21jYBqiSbtfe5N1hhUvtcdV3yojvTRr', amount: '10.00', period: 2592000 })
  assert.equal(calls.filter((c) => c.url.endsWith('/capabilities')).length, 1, 'asked once per client')

  const rs = await client.resolveSubscription(setup, { payer: TRON })
  assert.deepEqual(calls.at(-1)!.body, { setup, payer: TRON })
  assert.ok(rs.network === 'tron' && rs.contract === 'TUWgPz7ccfBYyP6pEKx8AUFuXNbSm5sYkK' && rs.chainId === NILE && rs.salt === payloadOf(setup).salt)
  assert.ok(rs.amountUnits === '10000000' && rs.feeBps === 150 && rs.networkFeeUnits === '50000' && typeof rs.start === 'number' && Object.keys(rs.typedData).length > 0)

  const opened = await client.openPaymentLink(link)
  assert.equal(calls.at(-1)!.url, 'https://api-test.p2flux.com/tron/v1/links/open')
  assert.equal(opened.intent, fx('link-open').body.intent)

  await assert.rejects(client.resolveRefund('p2trefund1.tt1.e30.' + 'ab'.repeat(32)), (e: unknown) => e instanceof P2FluxError && e.status === 'INVALID_REFUND_TOKEN')
  assert.equal(calls.at(-1)!.url, 'https://api-test.p2flux.com/tron/v1/refunds/resolve')

  const cancel = await client.prepareSubscriptionCancellation(tok('p2ts1', { chain: NILE }))
  assert.ok(cancel.network === 'tron' && cancel.chainId === NILE && cancel.to === 'TUWgPz7ccfBYyP6pEKx8AUFuXNbSm5sYkK' && cancel.data === '0xabcdef' && cancel.description.startsWith('revoke('))

  const intent = fx('payment-create').body.intent as string
  const ex = await client.exchangePaymentStatus(intent)
  assert.ok(ex.status === 'none' && ex.reference === fx('payment-push-status').body.reference && ex.txHashes.length === 0)
  await assert.rejects(client.startExchangePayment(intent), (e: unknown) => e instanceof P2FluxError && (e.status as string) === 'EXCHANGE_NOT_ENABLED' && e.action === 'INVALID_REQUEST' && e.raw.reason === 'EXCHANGE_OFF')
  const seller = await client.exchangeSellerStatus('TLv21jYBqiSbtfe5N1hhUvtcdV3yojvTRr')
  assert.deepEqual(calls.at(-1)!.body, { recipient: 'TLv21jYBqiSbtfe5N1hhUvtcdV3yojvTRr' })
  assert.equal(seller.exchangeEnabled, false)
  await client.acceptExchangePayment({ intent, txHash: '0x' + TXID, logIndex: 3 })
  assert.deepEqual(calls.at(-1)!.body, { intent, tx_id: TXID })
  await client.setExchangeSeller({ wallet: TRON, action: 'enable' })
  assert.deepEqual(calls.at(-1)!.body, { recipient: TRON, enabled: true })
  assert.ok(calls.every((c) => c.url.startsWith('https://api-test.p2flux.com/tron/')))
})

test('every client method given a Tron token or address goes to the Tron API or is refused locally', async () => {
  const KID_ = KID
  void KID_
  const intent = fx('payment-create').body.intent as string
  const setup = fx('subscription-create').body.setup as string
  const link = fx('link-create').body.link as string
  const manage = fx('link-create').body.manage as string
  const cap = tok('p2ts1', { chain: NILE, salt: '0x' + '11'.repeat(32) })
  const refundToken = 'p2trefund1.tt1.e30.' + 'ab'.repeat(32)
  const created = JSON.stringify({ id: 'e', type: 'subscription.created', data: { network: 'tron', subscription: cap, subscription_id: '0x' + 'cd'.repeat(32) } })
  const calls: Record<string, (c: ReturnType<typeof createP2Flux>) => Promise<unknown>> = {
    createPayment: (c) => c.createPayment({ recipient: TRON, amount: '5' }),
    resolvePayment: (c) => c.resolvePayment(intent),
    startExchangePayment: (c) => c.startExchangePayment(intent),
    exchangePaymentStatus: (c) => c.exchangePaymentStatus(intent),
    acceptExchangePayment: (c) => c.acceptExchangePayment({ intent, txHash: TXID, logIndex: 0 }),
    setExchangeSeller: (c) => c.setExchangeSeller({ wallet: TRON, action: 'enable' }),
    exchangeSellerStatus: (c) => c.exchangeSellerStatus(TRON),
    sponsorPayment: (c) => c.sponsorPayment({ intent, quote: 'q', payer: TRON, signature: '0x' }),
    submitAllowanceRestore: (c) => c.submitAllowanceRestore({ approveToken: tok('p2tapprove1'), quote: 'q', permitSignature: '0x', networkFeeSignature: '0x' }),
    createMerchantToken: (c) => c.createMerchantToken({ wallet: TRON, signature: '0x', issuedAt: 1 }),
    verifyPayment: (c) => c.verifyPayment(intent, TXID),
    createSubscription: (c) => c.createSubscription({ recipient: TRON, amount: '10', period: 86400 }),
    handleSubscriptionCreated: (c) => c.handleSubscriptionCreated(created, signed(created), { salt: '0x' + '11'.repeat(32), keys: KEYS, now: T }),
    resolveSubscription: (c) => c.resolveSubscription(setup),
    finalizeSubscription: (c) => c.finalizeSubscription(setup, TRON, '0x'),
    charge: (c) => c.charge(cap),
    subscriptionRegistered: (c) => c.subscriptionRegistered({ subscriptionId: '0x' + 'cd'.repeat(32), network: 'tron' }),
    subscriptionBySetup: (c) => c.subscriptionBySetup(setup),
    redeliverSubscriptionCreated: (c) => c.redeliverSubscriptionCreated(setup),
    createPaymentLink: (c) => c.createPaymentLink({ kind: 'once', recipient: TRON, amount: '5' }),
    openPaymentLink: (c) => c.openPaymentLink(link, TRON),
    subscribePaymentLink: (c) => c.subscribePaymentLink(link, cap),
    paymentLinkStatus: (c) => c.paymentLinkStatus({ manage }),
    collectPaymentLink: (c) => c.collectPaymentLink(manage, '0x' + 'cd'.repeat(32)),
    stopPaymentLink: (c) => c.stopPaymentLink(manage, '0x' + 'cd'.repeat(32)),
    status: (c) => c.status(cap),
    recoverPayment: (c) => c.recoverPayment(intent),
    recoverCharge: (c) => c.recoverCharge(cap, 0),
    createAllowanceRestoreSession: (c) => c.createAllowanceRestoreSession(cap),
    resolveAllowanceRestore: (c) => c.resolveAllowanceRestore(tok('p2tapprove1')),
    createCancellationSession: (c) => c.createCancellationSession(cap),
    prepareSubscriptionCancellation: (c) => c.prepareSubscriptionCancellation(cap),
    prepareRefund: (c) => c.prepareRefund({ intent, txHash: TXID }, '1'),
    verifyRefund: (c) => c.verifyRefund({ intent, txHash: TXID }, '1', TXID),
    resolveRefund: (c) => c.resolveRefund(refundToken),
    webhookDeliveries: (c) => c.webhookDeliveries({ intent }),
    redeliverWebhook: (c) => c.redeliverWebhook({ intent }, 'e'),
    handleNotification: (c) => c.handleNotification({ id: 'e', type: 'payment.paid', data: { intent, reference: fx('payment-create').body.reference, tx_id: TXID } }, { reference: fx('payment-create').body.reference as string }),
  }
  // Take no token or address (or, checkoutLink, build a URL without a request): nothing to route.
  const none = ['verifyWebhook', 'checkoutLink', 'rates', 'capabilities', 'prepareAllowanceRevocation', 'tron']
  const probe = p2flux(api().impl)
  assert.deepEqual(Object.keys(probe).filter((k) => !none.includes(k)).sort(), Object.keys(calls).sort(), 'a new client method needs a row here')

  for (const [name, run] of Object.entries(calls)) {
    const { impl, calls: sent } = api()
    let error: unknown
    await run(p2flux(impl)).catch((e: unknown) => (error = e))
    const toBase = sent.filter((c) => !c.url.startsWith('https://api-test.p2flux.com/tron/'))
    assert.deepEqual(toBase, [], `${name} sent a Tron value to the Base API`)
    if (sent.length === 0) {
      assert.ok(error instanceof P2FluxError && error.status === 'INVALID_REQUEST' && ['TRON_NOT_SUPPORTED_HERE', 'BASE_ONLY_OPTION'].includes(error.raw.reason as string), `${name}: no request and no local refusal (${String(error)})`)
    }
  }
})

test('review 1 lows: Base tx ids of dual links keep 0x, recoverPayment orderStatus, a bare Base hash gets 0x', async () => {
  const manage = tok('p2lm1', { c: 84532 })
  const dual = api({ '/v1/links/status': [200, { kind: 'once', id: '0x01', chain_id: 84532, recipient: BASE, tron_recipient: TRON, amount: '5.00', state: 'open', payments: [{ network: 'base', tx_id: '0x' + TXID, paid_at: 1 }, { network: 'tron', tx_id: TXID, paid_at: 2 }] }] })
  const st = await p2flux(dual.impl).paymentLinkStatus({ manage })
  const ids = JSON.stringify(st)
  assert.ok(ids.includes(`"txId":"0x${TXID}"`) && ids.includes(`"txId":"${TXID}"`), ids)

  const not = api({ 'tron:/v1/payments/verify': [200, { valid: false, code: 'PAYMENT_NOT_FOUND', status: 'underpaid' }] })
  const r = await p2flux(not.impl).recoverPayment(tok('p2t2'))
  assert.ok(!r.found && r.orderStatus === 'underpaid' && r.network === 'tron')

  const base = api({ 'base:/v1/payments/verify': [200, { valid: true, tx_hash: '0x' + TXID }] })
  await p2flux(base.impl).verifyPayment('p2f1.x', TXID)
  assert.deepEqual(base.calls[0]!.body, { intent: 'p2f1.x', tx_hash: '0x' + TXID })
})

test('live Nile: a Base link paid on Tron (payment names only the 0x tx_hash) gets the Tron txId', async () => {
  const manage = tok('p2lm1', { c: 84532 })
  const a = api({ '/v1/links/status': [200, { kind: 'once', id: '0x01', chain_id: 84532, recipient: BASE, tron_recipient: TRON, amount: '5.00', state: 'open', paid: true, payment: { network: 'tron', tx_hash: '0x' + TXID, block_number: '', reference: '0x11', amount_units: '5000000', timestamp: 9, payer: TRON } }] })
  const st = await p2flux(a.impl).paymentLinkStatus({ manage })
  assert.equal(st.payment?.txId, TXID)
  assert.equal(st.payment?.txHash, '0x' + TXID)
  const b = api({ '/v1/links/status': [200, { kind: 'once', id: '0x01', chain_id: 84532, recipient: BASE, amount: '5.00', state: 'open', paid: true, payment: { tx_hash: '0x' + TXID, block_number: '1', reference: '0x11', amount_units: '5000000', timestamp: 9 } }] })
  assert.equal((await p2flux(b.impl).paymentLinkStatus({ manage })).payment?.txId, undefined, 'a Base payment: unchanged')
})

test('PHP parity: a settling Tron payment is PAYMENT_CONFIRMING / WAIT, and recoverPayment finds it', async () => {
  const reference = '0x' + '11'.repeat(32)
  const intent = tok('p2t2', { reference })
  const { impl } = api({ 'tron:/v1/payments/verify': [200, { valid: false, code: 'PAYMENT_NOT_FOUND', status: 'confirming' }] })
  const v = await p2flux(impl).verifyPayment(intent, '')
  assert.ok(!v.valid && v.code === 'PAYMENT_CONFIRMING' && v.action === 'WAIT' && v.status === 'confirming')
  const r = await p2flux(impl).recoverPayment(intent)
  assert.ok(r.found && !r.valid && r.status === 'PAYMENT_CONFIRMING' && r.orderStatus === 'confirming')
  const note = { id: 'e', type: 'payment.paid', data: { network: 'tron', intent, reference, tx_id: TXID } }
  await assert.rejects(p2flux(impl).handleNotification(note, { reference }), (e: unknown) => e instanceof P2FluxError && e.status === 'PAYMENT_CONFIRMING' && e.action === 'WAIT')
})

test('PHP parity: payment.paid of a link paid on its other network (no intent) is confirmed from the invoice view', async () => {
  // Event shapes as core sends them (b03749d services/webhooks.ts tronLegs, e209537 api-tron/src/webhooks.ts).
  const lid = '0x' + 'c8'.repeat(16)
  const legRef = '0x' + '44'.repeat(32)
  const legTx = '0x' + 'ef'.repeat(32)
  const onTron = { id: 'e3', type: 'payment.paid', data: { network: 'tron', reference: legRef, tx_hash: legTx, amount: '5.000000', received: '5.000000', block_number: '123', gas_payment_mode: 'native', link_id: lid } }
  const onBase = { id: 'e4', type: 'payment.paid', data: { network: 'base', reference: legRef, tx_hash: legTx, amount: '5.000000', paid: '5.000000', paid_at: 9, payer: '0x' + 'aa'.repeat(20), block_number: '77', link_id: lid } }
  const baseManage = tok('p2lm1', { c: 84532, k: 'o', i: lid })
  const tronManage = tok('p2lm1', { c: NILE, k: 'o', i: lid })
  // Base invoice view, its Tron payment decided (b03749d routes/links.ts: legPayment(paid, owner)).
  const legPayment = { network: 'tron', tx_hash: legTx, block_number: '123', reference: legRef, amount_units: '5000000', timestamp: 9 }
  const baseView = { kind: 'once', id: lid, chain_id: 84532, state: 'open', paid: true, payment: legPayment }

  let a = api({ 'base:/v1/links/status': [200, baseView] })
  let r = await p2flux(a.impl).handleNotification(onTron, { linkId: lid, manage: baseManage })
  assert.ok(r.confirmed && r.dedupeKey === `${legRef}:${legTx}` && r.linkPayment?.network === 'tron', JSON.stringify(r))
  assert.deepEqual(a.calls[0]!.body, { manage: baseManage })

  a = api({ 'base:/v1/links/status': [200, { ...baseView, payment: { ...legPayment, tx_hash: '0x' + '01'.repeat(32) } }] })
  assert.equal((await p2flux(a.impl).handleNotification(onTron, { linkId: lid, manage: baseManage })).reason, 'NOT_YOUR_ORDER')
  a = api({ 'base:/v1/links/status': [200, { ...baseView, paid: false, payment: null }] })
  await assert.rejects(p2flux(a.impl).handleNotification(onTron, { linkId: lid, manage: baseManage }), (e: unknown) => e instanceof P2FluxError && e.status === 'PAYMENT_NOT_FOUND' && e.action === 'RETRY_LATER')

  // Tron invoice view, its Base payment decided (e209537 link-routes.ts view()).
  const tronView = { network: 'tron', kind: 'once', id: lid, chain_id: NILE, state: 'open', paid: true, payment: { network: 'base', tx_id: legTx, tx_hash: legTx, reference: legRef, paid_units: '5000000', paid: '5.000000', paid_at: 9 } }
  a = api({ 'tron:/v1/links/status': [200, tronView] })
  r = await p2flux(a.impl).handleNotification(onBase, { linkId: lid, manage: tronManage })
  assert.ok(r.confirmed && r.linkPayment?.network === 'base' && a.calls[0]!.url === 'https://api-test.p2flux.com/tron/v1/links/status', JSON.stringify(r))

  a = api()
  r = await p2flux(a.impl).handleNotification(onTron, { linkId: lid })
  assert.ok(!r.confirmed && r.reason === 'NEEDS_LINK_STATUS' && r.detail!.includes('manage') && a.calls.length === 0)
  assert.equal((await p2flux(a.impl).handleNotification(onTron, { linkId: '0x' + '00'.repeat(16), manage: baseManage })).reason, 'NOT_YOUR_ORDER')
  assert.equal(a.calls.length, 0)
  a = api({ 'base:/v1/links/status': [200, { kind: 'reusable', id: lid, chain_id: 84532, payments: [legPayment] }] })
  assert.equal((await p2flux(a.impl).handleNotification(onTron, { linkId: lid, manage: baseManage })).reason, 'NEEDS_LINK_STATUS')
  a = api({ 'base:/v1/links/status': [200, baseView] })
  assert.equal((await p2flux(a.impl).handleNotification({ ...onTron, data: { ...onTron.data, network: 'base' } }, { linkId: lid, manage: baseManage })).reason, 'NEEDS_LINK_STATUS')

  // Dual Base link status: the Tron legs as Base lists them (b03749d services/parent.ts legPayment).
  a = api({ 'base:/v1/links/status': [200, { kind: 'reusable', id: lid, chain_id: 84532, payments: [
    { tx_hash: '0x' + 'aa'.repeat(32), block_number: '5', reference: '0x' + '01'.repeat(32), amount_units: '1000000', timestamp: 3 },
    legPayment,
  ] }] })
  const st = await p2flux(a.impl).paymentLinkStatus({ manage: baseManage })
  assert.deepEqual(st.payments![1], { txHash: legTx, blockNumber: '123', reference: legRef, amountUnits: '5000000', timestamp: 9, network: 'tron', txId: legTx.slice(2) })
  assert.equal(st.payments![0]!.network, undefined)
})

test('PHP parity: Tron link subscription events, subscription.held, a direct subscription.charged never throws', async () => {
  const lid = '0x' + 'c8'.repeat(16)
  const subId = '0x' + 'ab'.repeat(32)
  const manage = tok('p2lm1', { c: NILE, k: 's', i: lid })
  // Tron link status (e209537 link-routes.ts subscriber()).
  const status = { network: 'tron', kind: 'subscription', id: lid, chain_id: NILE, state: 'open', subscribers: [{ subscription_id: subId, payer: TRON, state: 'active', started_at: 1, last_period: 2, paid_count: 3, last_tx: 'ef'.repeat(32), next_attempt_at: 9 }] }
  const { impl, calls } = api({ 'tron:/v1/links/status': [200, status] })
  const client = p2flux(impl)
  const ev = (type: string, period: number) => ({ id: 'e5', type, data: { network: 'tron', link_id: lid, subscription_id: subId, payer: TRON, state: 'active', paid_count: 3, period_index: period, tx_id: 'ef'.repeat(32) } })
  const r = await client.handleNotification(ev('subscription.charged', 2), { linkId: lid, manage })
  assert.ok(r.confirmed && r.dedupeKey === `${subId}:2` && calls[0]!.url === 'https://api-test.p2flux.com/tron/v1/links/status')
  assert.equal((await client.handleNotification(ev('subscription.charged', 1), { linkId: lid, manage })).reason, 'NOT_CURRENT')
  assert.equal((await client.handleNotification(ev('subscription.charged', 3), { linkId: lid, manage })).reason, 'NOT_CHARGED')
  assert.equal((await client.handleNotification(ev('subscription.updated', 2), { linkId: lid, manage })).subscriber?.state, 'active')
  // subscription.held (e209537 links.ts announceHold).
  const held = { id: 'e6', type: 'subscription.held', data: { network: 'tron', link_id: lid, subscription_id: subId, payer: TRON, state: 'active', paid_count: 3, period_index: 3, reason: 'NETWORK_FEE_HIGH', network_fee_units: '900000' } }
  const h = await client.handleNotification(held, { linkId: lid, manage })
  assert.ok(h.confirmed && h.type === 'subscription.held' && h.heldReason === 'NETWORK_FEE_HIGH' && h.subscriber?.subscriptionId === subId)
  // A direct Tron subscription's period 0 (e209537 subscriptions.ts: no link_id).
  const direct = { id: 'e7', type: 'subscription.charged', data: { network: 'tron', subscription_id: subId, payer: TRON, state: 'active', paid_count: 1, period_index: 0 } }
  for (const expect of [{ reference: '0x' + '11'.repeat(32) }, { linkId: lid, manage }]) {
    const a = api()
    const d = await p2flux(a.impl).handleNotification(direct, expect)
    assert.ok(!d.confirmed && d.reason === 'UNKNOWN_EVENT' && a.calls.length === 0)
  }
})

test('PHP parity: tron.post takes an API path only', async () => {
  const { impl, calls } = api()
  for (const bad of ['https://evil.example/v1/x', '//evil.example/v1/x', '/v1/../admin', '/v1//x', 'v1/x', '/v2/x', '/v1/x?y=1', '/v1/X']) {
    assert.throws(() => p2flux(impl).tron.post(bad), TypeError, bad)
  }
  assert.equal(calls.length, 0)
  await p2flux(impl).tron.post('/v1/subscriptions/finalize', {})
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/subscriptions/finalize')
})

// --- P2F-DUAL-SUB-001: one Base setup with the merchant's Tron wallet ---------------------------------------------

test('createSubscription: tronRecipient with a 0x recipient goes to the Base API as tron_recipient; with a T recipient it is refused locally', async () => {
  const { impl, calls } = api({ '/v1/subscriptions': [200, { setup_token: 'p2setup2.k.x.y', expires_at: 1, chain_id: 84532, contract: '0x' + '11'.repeat(20), amount: '10.000000', salt: '123', tron_recipient: TRON }] })
  const client = p2flux(impl)
  const s = await client.createSubscription({ recipient: '0x' + 'ab'.repeat(20), amount: '10', period: 2592000, tronRecipient: TRON })
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/v1/subscriptions')
  assert.equal((calls[0]!.body as Record<string, unknown>).tron_recipient, TRON)
  assert.equal(s.tronRecipient, TRON)
  await assert.rejects(client.createSubscription({ recipient: TRON, amount: '10', period: 2592000, tronRecipient: TRON }), (e: { raw: { reason: string } }) => e.raw.reason === 'BASE_ONLY_OPTION')
  assert.equal(calls.length, 1, 'nothing sent for the refused one')
})

test('handleSubscriptionCreated: the Tron signup of a dual setup is matched by the Base salt through its derived Tron salt, and checked against tronRecipient', async () => {
  const { keccak256 } = await import('../src/keccak.js')
  const baseSalt = '987654321987654321'
  const tronSalt = keccak256(new TextEncoder().encode(`p2flux.dual-sub.tron:${baseSalt}`))
  const event = (salt: string) => JSON.stringify({ id: '0x' + '78'.repeat(32), type: 'subscription.created', data: { network: 'tron', subscription: tok('p2ts1', { salt, amount: '10000000', period: 2592000 }), subscription_id: '0x' + 'ab'.repeat(32), payer: TRON, recipient: TRON, amount_units: '10000000', period: 2592000, setup_salt: baseSalt } })
  const { impl, calls } = api({ '/v1/subscriptions/status': [200, { network: 'tron', subscription_id: '0xab', recipient: TRON }] })
  const client = p2flux(impl)
  const body = event(tronSalt)
  const r = await client.handleSubscriptionCreated(body, signed(body), { salt: baseSalt, recipient: '0x' + 'ab'.repeat(20), tronRecipient: TRON, amountUnits: '10000000', period: 2592000, keys: KEYS, now: T })
  assert.equal(r.confirmed, true, JSON.stringify(r))
  assert.equal(r.network, 'tron')
  // `setup_salt` alone proves nothing: a capability whose salt is not derived from YOUR Base salt is somebody else's.
  const forged = event('0x' + '22'.repeat(32))
  assert.equal((await client.handleSubscriptionCreated(forged, signed(forged), { salt: baseSalt, keys: KEYS, now: T })).reason, 'NOT_YOUR_SETUP')
  assert.equal(calls.length, 1)
  assert.equal((await client.handleSubscriptionCreated(body, signed(body), { salt: baseSalt, tronRecipient: 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8', keys: KEYS, now: T })).reason, 'TERMS_MISMATCH')
})

test('createPaymentLink: a dual subscription link sends tron_recipient and single to the Base API; single with a T recipient is refused locally', async () => {
  const { impl, calls } = api({ '/v1/links': [200, { kind: 'subscription', id: '0x' + '12'.repeat(16), link: 'p2l1.a.b.c', manage: 'p2lm1.a.b.c', dual: true, single: true }] })
  const client = p2flux(impl)
  const made = await client.createPaymentLink({ kind: 'subscription', recipient: '0x' + 'ab'.repeat(20), amount: '10', period: 2592000, tronRecipient: TRON, single: true })
  assert.deepEqual([(calls[0]!.body as Record<string, unknown>).tron_recipient, (calls[0]!.body as Record<string, unknown>).single], [TRON, true])
  assert.equal(made.raw.single, true)
  await assert.rejects(client.createPaymentLink({ kind: 'subscription', recipient: TRON, amount: '10', period: 2592000, single: true }), (e: { raw: { reason: string } }) => e.raw.reason === 'BASE_ONLY_OPTION')
  // A public dual link is asked for with dual: true (explicit opt-in, core review 1 L2); never sent when not given.
  await client.createPaymentLink({ kind: 'subscription', recipient: '0x' + 'ab'.repeat(20), amount: '10', period: 2592000, tronRecipient: TRON, dual: true })
  assert.equal((calls[1]!.body as Record<string, unknown>).dual, true)
  assert.equal('dual' in (calls[0]!.body as Record<string, unknown>), false)
  await assert.rejects(client.createPaymentLink({ kind: 'subscription', recipient: TRON, amount: '10', period: 2592000, dual: true }), (e: { raw: { reason: string } }) => e.raw.reason === 'BASE_ONLY_OPTION')
})

test('paymentLinkStatus: a dual subscription link names each subscriber\'s network', async () => {
  const { impl } = api({ '/v1/links/status': [200, { kind: 'subscription', id: '0x' + '12'.repeat(16), subscribers: [{ subscription_id: '0x' + '01'.repeat(32), payer: TRON, state: 'active', started_at: 1, last_period: 0, network: 'tron' }, { subscription_id: '0x' + '02'.repeat(32), payer: '0x' + 'ab'.repeat(20), state: 'active', started_at: 1, last_period: 0 }] }] })
  const st = await p2flux(impl).paymentLinkStatus({ manage: 'p2lm1.a.b.c' })
  assert.deepEqual(st.subscribers!.map((x) => x.network), ['tron', undefined])
})
