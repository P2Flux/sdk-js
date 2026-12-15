/**
 * USDT on Tron through the same client: which API each call goes to, the exact wire fields the Tron API
 * (P2Flux/core apps/api-tron) takes, and the answers read back into the existing result shapes.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPrivateKey, sign } from 'node:crypto'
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
    const [status, body] = answers[new URL(String(url)).pathname.replace(/^\/tron/, '')] ?? [200, {}]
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

  await p2flux(impl).verifyPayment(intent)
  assert.deepEqual(calls[1]!.body, { intent }, 'no transaction id: the API searches')

  const late = api({ '/v1/payments/verify': [200, { valid: false, code: 'PAYMENT_NOT_FOUND', status: 'late' }] })
  const nv = await p2flux(late.impl).verifyPayment(intent)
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
  const prep = await client.prepareRefund({ intent, txId: '0x' + TXID }, '5000000')
  assert.equal(calls[0]!.url, 'https://api-test.p2flux.com/tron/v1/refunds/prepare')
  assert.deepEqual(calls[0]!.body, { intent, tx_id: TXID, amount: '5000000' })
  assert.deepEqual(prep.transfer, { from: TRON, contract: 'TXYZ', function: 'transfer(address,uint256)', to: 'TPayer', amountUnits: '5000000' })
  assert.ok(prep.network === 'tron' && prep.refundedUnits === '0' && prep.checkoutUrl!.endsWith('p2trefund1.x'))

  const v = await client.verifyRefund({ intent, txId: TXID }, '5000000', 'ef'.repeat(32))
  assert.deepEqual(calls[1]!.body, { intent, tx_id: TXID, refund_amount: '5000000', refund_tx_id: 'ef'.repeat(32) })
  assert.ok(!v.refunded && v.confirming && v.status === 'REFUND_CONFIRMING' && v.action === 'WAIT')
  assert.ok(v.txHash === '0x' + 'ef'.repeat(32) && v.txId === 'ef'.repeat(32))

  const done = api({ '/v1/refunds/verify': [200, { network: 'tron', status: 'REFUNDED', refund_tx_id: 'ef'.repeat(32), refund_amount: '5.000000', refunded_units: '5000000', refund_state: 'refunded' }] })
  const manage = tok('p2lm1', { c: NILE })
  const r = await p2flux(done.impl).verifyRefund({ manage, txId: TXID }, '5000000', 'ef'.repeat(32))
  assert.deepEqual(done.calls[0]!.body, { manage, tx_id: TXID, refund_amount: '5000000', refund_tx_id: 'ef'.repeat(32) })
  assert.ok(r.refunded && r.refundState === 'refunded' && r.refundedUnits === '5000000' && r.amount === '5.000000')

  const seller = api({ '/v1/refunds/prepare': [403, { error: 'EXCHANGE_NOT_SELLER', action: 'INVALID_REQUEST', reason: 'MERCHANT_TOKEN_REQUIRED' }] })
  await assert.rejects(p2flux(seller.impl).prepareRefund({ intent, txId: TXID }, '1'), (e: unknown) => e instanceof P2FluxError && e.status === 'EXCHANGE_NOT_SELLER' && e.action === 'INVALID_REQUEST')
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
  assert.deepEqual(normalizeWebhookEvent({ id: 'e', type: 'payment.paid', data: { network: 'tron', tx_id: TXID, reference: '0x1' } }), { network: 'tron', tx_id: TXID, reference: '0x1', type: 'payment.paid', txId: TXID })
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
  const c = await client.charge(tok('p2ts1'), { merchantRef: 'INV-1' })
  assert.ok(!c.ok && c.status === 'INVALID_REQUEST' && c.action === 'INVALID_REQUEST' && !c.retryable && c.network === 'tron')
  assert.deepEqual(c.raw.options, ['merchantRef'])
  assert.equal(calls.length, 0, 'nothing was sent')
})
