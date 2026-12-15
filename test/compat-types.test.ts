/**
 * Merchant code written against the public types before Tron, unchanged. `npm run typecheck` (CI) compiles this
 * file: a change to a public type that breaks code like this fails CI, not a merchant's build.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createP2Flux } from '../src/index.js'
import type { PaymentVerification, RefundOriginal, RecoveredPayment, PreparedTransaction, ResolvedRefund } from '../src/index.js'

// Every refund original still carries txHash.
const hashOf = (o: RefundOriginal): string => o.txHash

// A valid verdict's txHash is a string, used as one.
const hashOfPaid = (v: PaymentVerification): string => (v.valid ? v.txHash.toLowerCase() : '')

// Base results read as before; new members are optional.
const recovered = (r: RecoveredPayment): string => (r.found ? r.txHash ?? '' : r.status ?? '')
const prepared = (t: PreparedTransaction): [number, string, string] => [t.chainId, t.to, t.data]
const refund = (r: ResolvedRefund): string => `${r.chainId} ${r.amountUnits}`

test('pre-Tron merchant code compiles and runs', async () => {
  assert.equal(hashOf({ intent: 'p2f1.x', txHash: '0xab' }), '0xab')
  assert.equal(hashOf({ subscription: 'p2s2.x', periodIndex: 3, txHash: '0xcd' }), '0xcd')
  const client = createP2Flux({
    apiUrl: 'https://api-test.p2flux.com',
    fetch: (async () => ({ status: 200, json: async () => ({ valid: true, tx_hash: '0xAB', reference: '0x1' }) })) as unknown as typeof fetch,
  })
  // The two-argument call merchants make, with a required hash.
  const v = await client.verifyPayment('p2f1.x', '0xab')
  assert.equal(hashOfPaid(v), '0xab')
  assert.equal(typeof recovered, 'function')
  assert.equal(typeof prepared, 'function')
  assert.equal(typeof refund, 'function')
})
