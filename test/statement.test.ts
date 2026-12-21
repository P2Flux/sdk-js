/**
 * The accounting statement, against a recorded-log JSON-RPC stub: no network, no chain.
 *
 * The stub serves blocks 2 s apart, answers eth_getLogs with real topic/range filtering (and refuses
 * ranges over 5,000 blocks, so the halving path runs), and receipts for native payments.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createP2Flux } from '../src/index.js'
import { NETWORKS, statement, statementOn, toCsv, TOPICS, type StatementRow } from '../src/statement.js'
import { keccak256 } from '../src/keccak.js'

const net = NETWORKS['base-sepolia']
const GENESIS = 1_790_000_000
const LATEST = 46_500_000
const tsOf = (n: number) => GENESIS + 2 * n

const addr = (c: string) => '0x' + c.repeat(40)
const topic = (a: string) => '0x' + a.slice(2).padStart(64, '0')
const word = (n: bigint) => n.toString(16).padStart(64, '0')
const data = (...n: bigint[]) => '0x' + n.map(word).join('')
const hash = (c: string) => '0x' + c.repeat(64)

const WALLET = addr('a')
const OTHER = addr('b')
const P1 = addr('1') // native payer
const P2 = addr('2') // sponsored payer
const P3 = addr('3') // subscriber
const STRANGER = addr('9')
const REF1 = hash('e')
const REF2 = hash('f')
const SUB = hash('d')

type Log = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string }
const log = (address: string, topics: string[], d: string, block: number, tx: string, index = 0): Log => ({
  address,
  topics,
  data: d,
  blockNumber: '0x' + block.toString(16),
  transactionHash: tx,
  logIndex: '0x' + index.toString(16),
})
const transfer = (from: string, to: string, units: bigint, block: number, tx: string, index = 0) =>
  log(net.usdc, [TOPICS.transfer, topic(from), topic(to)], data(units), block, tx, index)

const B1 = 46_440_000 // native payment, 10.00
const B2 = 46_441_000 // sponsored payment, 12.50
const B3 = 46_442_000 // subscription charge, 5.00
const B4 = 46_443_000 // refund 1.00 to P1 (listed)
const B5 = 46_444_000 // transfer to a stranger (not listed), and one to P2 above its payment (not listed)
const BS = 46_300_000 // "September": a payment by P4, before every window below (~3.4 days before B6)
const B6 = 46_445_000 // "October": refund 5.00 to P4
const P4 = addr('4')
const REF3 = hash('b')

const LOGS: Log[] = [
  log(net.splitter, [TOPICS.paid, REF1, topic(WALLET), topic(net.usdc)], data(9_900_000n, 100_000n), B1, hash('1'), 3),
  log(net.splitter, [TOPICS.paid, hash('0'), topic(OTHER), topic(net.usdc)], data(1n, 0n), B1, hash('7')),
  log(net.sponsoredSplitter, [TOPICS.sponsoredPaid, REF2, topic(WALLET), topic(P2)], data(12_275_000n, 125_000n, 4_147n, 100_000n), B2, hash('2')),
  log(net.recurring, [TOPICS.subscriptionCharged, SUB, topic(P3), topic(WALLET)], data(4n, 4_900_000n, 50_000n, 50_000n, 3_000n), B3, hash('3')),
  transfer(WALLET, P1, 1_000_000n, B4, hash('4')),
  transfer(WALLET, STRANGER, 2_000_000n, B5, hash('5')),
  transfer(WALLET, P2, 99_000_000n, B5, hash('6'), 1),
  log(net.splitter, [TOPICS.paid, REF3, topic(WALLET), topic(net.usdc)], data(19_800_000n, 200_000n), BS, hash('9'), 2),
  transfer(WALLET, P4, 5_000_000n, B6, hash('a')),
  // Before the window: must not appear.
  log(net.splitter, [TOPICS.paid, hash('c'), topic(WALLET), topic(net.usdc)], data(1n, 0n), 46_000_000, hash('8')),
]
// The refund case (see "statement refunds" below): wallet W2, payer P5.
const W2 = addr('7')
const P5 = addr('8')
const REF5 = hash('5')
const REF6 = hash('6')
LOGS.push(
  log(net.sponsoredSplitter, [TOPICS.sponsoredPaid, REF5, topic(W2), topic(P5)], data(9_900_000n, 100_000n, 0n, 0n), 46_440_100, hash('c')),
  log(net.sponsoredSplitter, [TOPICS.sponsoredPaid, REF6, topic(W2), topic(P5)], data(990_000n, 10_000n, 0n, 0n), 46_440_200, hash('d')),
  transfer(W2, P5, 10_000_000n, 46_441_100, hash('e')),
  transfer(W2, P5, 10_000_000n, 46_441_200, hash('f')),
  transfer(W2, P5, 10_000_000n, 46_441_300, hash('0')),
  transfer(W2, P5, 1_000_000n, 46_441_400, '0x' + 'ab'.repeat(32)),
)
// The payers' USDC transfers into the wallet (what a receipt holds too): the payer of a native payment.
const W4 = addr('e') // a native payment whose transfer is not in the logs: the payer comes from the receipt
LOGS.push(
  transfer(P1, WALLET, 9_900_000n, B1, hash('1'), 1),
  transfer(P4, WALLET, 19_800_000n, BS, hash('9'), 1),
  transfer(addr('5'), WALLET, 1n, 46_000_000, hash('8'), 1),
  log(net.splitter, [TOPICS.paid, hash('3'), topic(W4), topic(net.usdc)], data(2_000_000n, 0n), 46_440_400, '0x' + 'cd'.repeat(32), 4),
)
const RECEIPTS: Record<string, unknown> = {
  ['0x' + 'cd'.repeat(32)]: { from: addr('5'), logs: [] },
  [hash('9')]: { from: P4, logs: [transfer(P4, WALLET, 19_800_000n, BS, hash('9'), 1)] },
  [hash('1')]: { from: addr('5'), logs: [transfer(P1, WALLET, 9_900_000n, B1, hash('1'), 1), transfer(P1, addr('f'), 100_000n, B1, hash('1'), 2)] },
}

const matches = (want: unknown, got: string | undefined) =>
  want === null || want === undefined || (Array.isArray(want) ? want.some((w) => w.toLowerCase() === got?.toLowerCase()) : String(want).toLowerCase() === got?.toLowerCase())

/** `limit`: the widest eth_getLogs range served (wider is a JSON-RPC error); `status(n)`: the HTTP status of the n-th request. */
/* `tsAt`: the chain's block times (default 2 s a block); `earliest`: the first block a pruned node still serves logs for. */
const rpcStub = ({ limit = 5_000, status = (_n: number): number => 200, tsAt = tsOf, earliest = 0 } = {}) => {
  let requests = 0
  const seen: { method: string; params: unknown[] }[] = []
  const answer = (method: string, params: unknown[]): { result?: unknown; error?: unknown } => {
    seen.push({ method, params })
    if (method === 'eth_getBlockByNumber') {
      const n = params[0] === 'latest' ? LATEST : parseInt(params[0] as string, 16)
      return { result: { number: '0x' + n.toString(16), timestamp: '0x' + tsAt(n).toString(16) } }
    }
    if (method === 'eth_getLogs') {
      const f = params[0] as { address: string; fromBlock: string; toBlock: string; topics: unknown[] }
      const from = parseInt(f.fromBlock, 16)
      const to = parseInt(f.toBlock, 16)
      if (from < earliest) return { error: { code: -32000, message: `pruned history unavailable: requested ${from}, earliest available ${earliest}` } }
      if (to - from > limit) return { error: { code: -32005, message: `query exceeds max block range ${limit}` } }
      return {
        result: LOGS.filter((l) => {
          const n = parseInt(l.blockNumber, 16)
          return l.address.toLowerCase() === f.address.toLowerCase() && n >= from && n <= to && f.topics.every((t, i) => matches(t, l.topics[i]))
        }),
      }
    }
    if (method === 'eth_getTransactionReceipt') return { result: RECEIPTS[params[0] as string] ?? null }
    return { error: { code: -32601, message: `no ${method}` } }
  }
  const impl = (async (_url: string, init: { body: string }) => {
    const code = status(requests++)
    if (code !== 200) return { ok: false, status: code, json: async () => ({}) } as never
    const body = JSON.parse(init.body) as { id: number; method: string; params: unknown[] } | { id: number; method: string; params: unknown[] }[]
    const one = (r: { id: number; method: string; params: unknown[] }) => ({ jsonrpc: '2.0', id: r.id, ...answer(r.method, r.params) })
    const out = Array.isArray(body) ? body.map(one).reverse() : one(body) // batches may come back in any order
    return { ok: true, status: 200, json: async () => out } as never
  }) as unknown as typeof fetch
  return { impl, seen, requests: () => requests }
}

const intent = (payload: Record<string, unknown>) => `p2f1.k1.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`

const run = (extra: Partial<Parameters<typeof statement>[0]> = {}) =>
  statement({
    wallet: WALLET,
    from: new Date(tsOf(B1 - 50_000) * 1000),
    to: tsOf(B5 + 10),
    network: 'base-sepolia',
    rpcUrls: ['https://rpc.example'],
    fetch: rpcStub().impl,
    ...extra,
  })

test('the event topics are the keccak of the contracts\' event signatures', () => {
  const k = (s: string) => keccak256(new TextEncoder().encode(s))
  assert.equal(TOPICS.paid, k('Paid(bytes32,address,address,uint256,uint256)'))
  assert.equal(TOPICS.sponsoredPaid, k('SponsoredPaid(bytes32,address,address,uint256,uint256,uint256,uint256)'))
  assert.equal(TOPICS.subscriptionCharged, k('SubscriptionCharged(bytes32,address,address,uint256,uint256,uint256,uint256,uint256)'))
  assert.equal(TOPICS.transfer, k('Transfer(address,address,uint256)'))
  assert.equal(TOPICS.paymentSettled, k('PaymentSettled(bytes32,bytes32,address,address,uint256,uint256,uint256,uint256,uint8)'))
})

test('statement: native, sponsored, subscription and a refund to a known payer, in block order', async () => {
  /* A pasted intent is decoded without its signature: a merchant_ref that breaks the API's own rule
   * (a formula, spaces, too long) is not joined. */
  const forged = await run({ intents: [intent({ v: 1, reference: REF1, mr: '=HYPERLINK("http://x")' }), intent({ v: 1, reference: REF2, mr: 'a b' })] })
  assert.deepEqual(forged.map((r) => r.merchant_ref), ['', '', '', ''])
  const rows = await run({ intents: [intent({ v: 1, reference: REF1, mr: 'INV-1042' }), 'not-an-intent'] })
  assert.deepEqual(rows, [
    {
      date: new Date(tsOf(B1) * 1000).toISOString(),
      tx_hash: hash('1'),
      kind: 'payment',
      payer: P1,
      reference: REF1,
      merchant_ref: 'INV-1042',
      gross: '10.000000',
      p2flux_fee: '0.100000',
      network_fee: '0.000000',
      net: '9.900000',
    },
    {
      date: new Date(tsOf(B2) * 1000).toISOString(),
      tx_hash: hash('2'),
      kind: 'payment',
      payer: P2,
      reference: REF2,
      merchant_ref: '',
      gross: '12.500000',
      p2flux_fee: '0.125000',
      network_fee: '0.100000',
      net: '12.275000',
    },
    {
      date: new Date(tsOf(B3) * 1000).toISOString(),
      tx_hash: hash('3'),
      kind: 'subscription',
      payer: P3,
      reference: SUB,
      merchant_ref: '',
      gross: '5.000000',
      p2flux_fee: '0.050000',
      network_fee: '0.050000',
      net: '4.900000',
    },
    {
      date: new Date(tsOf(B4) * 1000).toISOString(),
      tx_hash: hash('4'),
      kind: 'refund?',
      payer: P1,
      reference: REF1,
      merchant_ref: 'INV-1042',
      gross: '-1.000000',
      p2flux_fee: '0.000000',
      network_fee: '0.000000',
      net: '-1.000000',
    },
  ] satisfies StatementRow[])
})

test('statement: the window is by date, and a big range is split until the node accepts it', async () => {
  const stub = rpcStub()
  const rows = await run({ from: tsOf(B2), to: tsOf(B3), fetch: stub.impl })
  assert.deepEqual(rows.map((r) => r.tx_hash), [hash('2'), hash('3')])
  const logCalls = stub.seen.filter((c) => c.method === 'eth_getLogs')
  assert.ok(logCalls.every((c) => { const f = c.params[0] as { fromBlock: string; toBlock: string }; return parseInt(f.toBlock, 16) >= parseInt(f.fromBlock, 16) }))
  // No reads below a contract's deploy block - nor below the window: the wallet sent nothing, so there is no refund to look back for.
  assert.ok(logCalls.every((c) => parseInt((c.params[0] as { fromBlock: string }).fromBlock, 16) >= net.splitterDeployBlock))
  assert.ok(logCalls.every((c) => parseInt((c.params[0] as { fromBlock: string }).fromBlock, 16) >= B2 - 10))
})

test('statement: September payment, October refund - the October statement shows the refund, not the payment', async () => {
  const october = { from: tsOf(B6 - 1_000), to: tsOf(B6 + 10) }
  assert.deepEqual(await run({ ...october, intents: [intent({ v: 1, reference: REF3, mr: 'INV-0930' })] }), [
    {
      date: new Date(tsOf(B6) * 1000).toISOString(),
      tx_hash: hash('a'),
      kind: 'refund?',
      payer: P4,
      reference: REF3,
      merchant_ref: 'INV-0930',
      gross: '-5.000000',
      p2flux_fee: '0.000000',
      network_fee: '0.000000',
      net: '-5.000000',
    },
  ] satisfies StatementRow[])
  // The payment is ~3.4 days before the window: a 1-day look-back (or none) does not reach it.
  assert.deepEqual(await run({ ...october, lookbackDays: 1 }), [])
  assert.deepEqual(await run({ ...october, lookbackDays: 0 }), [])
})

test('statementOn: the same rows from contracts and endpoints named by the caller (no network table)', async () => {
  const { chainId: _c, rpcUrls: _r, retired: _x, ...contracts } = net
  const window = { wallet: WALLET, from: tsOf(B2), to: tsOf(B3) }
  assert.deepEqual(
    await statementOn(contracts, { ...window, rpcUrls: ['https://rpc.example'], fetch: rpcStub().impl }),
    await run(window),
  )
  await assert.rejects(statementOn(contracts, { ...window, rpcUrls: [] }), TypeError)
})

test('statement: a wallet with nothing in the window is an empty list; bad input is a TypeError', async () => {
  assert.deepEqual(await run({ wallet: addr('c') }), [])
  await assert.rejects(run({ wallet: 'nope' }), TypeError)
  await assert.rejects(run({ from: tsOf(B2), to: tsOf(B1) }), TypeError)
  await assert.rejects(run({ network: 'mars' as never }), TypeError)
  await assert.rejects(run({ lookbackDays: -1 }), TypeError)
})

test('statement: an RPC that keeps failing is an error, not a short statement', async () => {
  const dead = (async () => ({ ok: false, status: 503, json: async () => ({}) })) as unknown as typeof fetch
  await assert.rejects(run({ fetch: dead }))
})

const ROWS: StatementRow[] = [
  { date: '2026-10-01T12:00:00.000Z', tx_hash: hash('1'), kind: 'payment', payer: P1, reference: REF1, merchant_ref: '-INV,"1"', gross: '10.000000', p2flux_fee: '0.100000', network_fee: '0.000000', net: '9.900000' },
  { date: '2026-10-02T08:30:00.000Z', tx_hash: hash('4'), kind: 'refund?', payer: P1, reference: REF1, merchant_ref: '', gross: '-1.000000', p2flux_fee: '0.000000', network_fee: '0.000000', net: '-1.000000' },
]

test('toCsv: generic, xero and quickbooks', () => {
  assert.equal(
    toCsv(ROWS),
    [
      'date,tx_hash,kind,payer,reference,merchant_ref,gross,p2flux_fee,network_fee,net',
      `2026-10-01T12:00:00.000Z,${hash('1')},payment,${P1},${REF1},"'-INV,""1""",10.000000,0.100000,0.000000,9.900000`,
      `2026-10-02T08:30:00.000Z,${hash('4')},refund?,${P1},${REF1},,-1.000000,0.000000,0.000000,-1.000000`,
    ].join('\r\n') + '\r\n',
  )
  assert.equal(
    toCsv(ROWS, 'xero'),
    [
      'Date,Amount,Payee,Description,Reference',
      `01/10/2026,9.90,${P1},"P2Flux payment ${hash('1')}: gross 10.000000, P2Flux fee 0.100000, network fee 0.000000, net 9.900000","'-INV,""1"""`,
      `02/10/2026,-1.00,${P1},"P2Flux refund? ${hash('4')}: gross -1.000000, P2Flux fee 0.000000, network fee 0.000000, net -1.000000",${REF1}`,
    ].join('\r\n') + '\r\n',
  )
  assert.equal(
    toCsv(ROWS, 'quickbooks'),
    [
      'Date,Description,Amount',
      `10/01/2026,"P2Flux payment -INV,""1"" ${hash('1')}: gross 10.000000, P2Flux fee 0.100000, network fee 0.000000, net 9.900000",9.90`,
      `10/02/2026,"P2Flux refund? ${REF1} ${hash('4')}: gross -1.000000, P2Flux fee 0.000000, network fee 0.000000, net -1.000000",-1.00`,
    ].join('\r\n') + '\r\n',
  )
  assert.throws(() => toCsv(ROWS, 'excel' as never), TypeError)
})

test('toCsv: Xero and QuickBooks amounts have 2 decimals, half away from zero (generic keeps 6)', () => {
  const nets = ['0.004999', '0.005000', '-0.005000', '-0.004999', '1234.565000', '0.000000']
  const rows = nets.map((n) => ({ ...ROWS[0]!, merchant_ref: '', gross: n, net: n }))
  const amounts = (csv: string, col: number) => csv.trim().split('\r\n').slice(1).map((l) => l.split(',').at(col))
  const want = ['0.00', '0.01', '-0.01', '0.00', '1234.57', '0.00']
  assert.deepEqual(amounts(toCsv(rows, 'xero'), 1), want)
  assert.deepEqual(amounts(toCsv(rows, 'quickbooks'), -1), want)
  assert.deepEqual(amounts(toCsv(rows), -1), nets)
})

// --- currencies: USD 1:1, EUR and GBP at the ECB rate of the row's day, from the API's /v1/rates -----

/** The API's /v1/rates for the asked range: every day 1.0799 USD and 0.83728 GBP per EUR. */
const withRates = (rpc: typeof fetch) => {
  const asked: { from: string; to: string }[] = []
  const impl = (async (url: string, init: { body: string }) => {
    if (!String(url).endsWith('/v1/rates')) return rpc(url, init as never)
    const range = JSON.parse(init.body) as { from: string; to: string }
    asked.push(range)
    const rates: Record<string, unknown> = {}
    for (let d = Date.parse(range.from); d <= Date.parse(range.to); d += 86_400_000) {
      const day = new Date(d).toISOString().slice(0, 10)
      rates[day] = { USD: 1.0799, GBP: 0.83728, rate_date: day }
    }
    return { ok: true, status: 200, json: async () => ({ source: 'ECB', base: 'EUR', fetched_at: 1, rates }) } as never
  }) as unknown as typeof fetch
  return { impl, asked }
}

/** Identical copy in sdk-php tests/fixtures: both SDKs must produce these bytes. */
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/statement-currencies.json', import.meta.url), 'utf8')) as Record<'generic' | 'xero' | 'quickbooks', string>

test('statement currencies: value_usd (1:1), value_eur, value_gbp of net at the day\'s ECB rate, rate_date; one rates call', async () => {
  const stub = withRates(rpcStub().impl)
  const rows = await run({ currencies: ['EUR', 'GBP'], apiUrl: 'https://api.p2flux.example', fetch: stub.impl, intents: [intent({ v: 1, reference: REF1, mr: 'INV-1042' })] })
  assert.equal(stub.asked.length, 1)
  assert.deepEqual(stub.asked[0], { from: rows[0]!.date.slice(0, 10), to: rows.at(-1)!.date.slice(0, 10) })
  // 9.9 / 1.0799 = 9.1675...; * 0.83728 = 7.6757...; the refund -1 -> -0.93 EUR, -0.78 GBP.
  assert.deepEqual(
    rows.map((r) => [r.net, r.value_usd, r.value_eur, r.value_gbp, r.rate_date === r.date.slice(0, 10)]),
    [
      ['9.900000', '9.90', '9.17', '7.68', true],
      ['12.275000', '12.28', '11.37', '9.52', true],
      ['4.900000', '4.90', '4.54', '3.80', true],
      ['-1.000000', '-1.00', '-0.93', '-0.78', true],
    ],
  )
  assert.equal(toCsv(rows), FIXTURE.generic)
  assert.equal(toCsv(rows, 'xero'), FIXTURE.xero)
  assert.equal(toCsv(rows, 'quickbooks'), FIXTURE.quickbooks)

  const gbpOnly = await run({ currencies: ['GBP'], fetch: withRates(rpcStub().impl).impl })
  assert.deepEqual(Object.keys(gbpOnly[0]!).slice(-4), ['net', 'value_usd', 'value_gbp', 'rate_date'])
  assert.equal(toCsv(gbpOnly).split('\r\n')[0], 'date,tx_hash,kind,payer,reference,merchant_ref,gross,p2flux_fee,network_fee,net,value_usd,value_gbp,rate_date')
})

test('statement currencies: none asked = no rates call and no new columns; a day without a rate or a bad currency is an error', async () => {
  const stub = withRates(rpcStub().impl)
  const rows = await run({ fetch: stub.impl })
  assert.equal(stub.asked.length, 0)
  assert.equal('value_usd' in rows[0]!, false)
  const noRates = (async (url: string, init: never) =>
    String(url).endsWith('/v1/rates') ? ({ ok: true, status: 200, json: async () => ({ source: 'ECB', base: 'EUR', fetched_at: 1, rates: {} }) } as never) : rpcStub().impl(url, init)) as unknown as typeof fetch
  await assert.rejects(run({ currencies: ['EUR'], fetch: noRates }), /no ECB rate/)
  const down = (async (url: string, init: never) =>
    String(url).endsWith('/v1/rates') ? ({ ok: false, status: 503, json: async () => ({ error: 'RATES_UNAVAILABLE' }) } as never) : rpcStub().impl(url, init)) as unknown as typeof fetch
  await assert.rejects(run({ currencies: ['EUR'], fetch: down }), /RATES_UNAVAILABLE/)
  await assert.rejects(run({ currencies: ['JPY' as never] }), TypeError)
})

test('client.rates: GET-equivalent POST /v1/rates, camelCase', async () => {
  const calls: { path: string; body: unknown }[] = []
  const impl = (async (url: string, init: { body: string }) => {
    calls.push({ path: new URL(String(url)).pathname, body: JSON.parse(init.body) })
    return { status: 200, json: async () => ({ source: 'ECB', base: 'EUR', fetched_at: 7, rates: { '2026-10-24': { USD: 1.1193, GBP: 0.83728, rate_date: '2026-10-23' } } }) } as never
  }) as unknown as typeof fetch
  const r = await createP2Flux({ apiUrl: 'https://api.p2flux.example', fetch: impl }).rates({ from: '2026-10-24', to: '2026-10-24' })
  assert.deepEqual(calls, [{ path: '/v1/rates', body: { from: '2026-10-24', to: '2026-10-24' } }])
  assert.deepEqual(r, { source: 'ECB', base: 'EUR', fetchedAt: 7, rates: { '2026-10-24': { USD: 1.1193, GBP: 0.83728, rateDate: '2026-10-23' } } })
})

// --- refunds: each payment can be refunded only up to its gross, the exact-amount payment first ---------
/** Identical copy in sdk-php tests/fixtures. */
const REFUNDS = readFileSync(new URL('./fixtures/statement-refunds.csv', import.meta.url), 'utf8')

test('statement refunds: P5 pays 10 and 1, the wallet sends 10, 10, 10, 1 - one -10 and one -1, the other 10s are not refunds', async () => {
  const rows = await run({ wallet: W2 })
  assert.deepEqual(
    rows.map((r) => [r.kind, r.reference, r.net]),
    [
      ['payment', REF5, '9.900000'],
      ['payment', REF6, '0.990000'],
      ['refund?', REF5, '-10.000000'],
      ['refund?', REF6, '-1.000000'],
    ],
  )
  assert.equal(toCsv(rows), REFUNDS)
})

test('statement RPC: getLogs spans go 20 to a batch, and native payers come from one Transfer scan, not a receipt each', async () => {
  const stub = rpcStub({ limit: 1_000_000 })
  const rows = await run({ from: tsOf(B1 - 30 * 43_200), to: tsOf(B5 + 10), fetch: stub.impl })
  assert.deepEqual(rows, await run({ from: tsOf(B1 - 30 * 43_200), to: tsOf(B5 + 10) }), 'the same rows as with a node that refuses wide ranges')
  assert.ok(stub.requests() <= 40, `30 days in ${stub.requests()} HTTP requests`)
  assert.equal(stub.seen.filter((c) => c.method === 'eth_getTransactionReceipt').length, 0)
})

test('statement RPC: a payment whose transfer is not in the logs still gets its payer from the receipt', async () => {
  const stub = rpcStub()
  const [row] = await run({ wallet: W4, fetch: stub.impl })
  assert.equal(row!.payer, addr('5'))
  assert.deepEqual(stub.seen.filter((c) => c.method === 'eth_getTransactionReceipt').map((c) => c.params[0]), ['0x' + 'cd'.repeat(32)])
})

test('statement RPC: HTTP 429 is retried with backoff, never taken for "range too large"', async () => {
  const stub = rpcStub({ limit: 1_000_000, status: (n) => (n === 3 ? 429 : 200) })
  const rows = await run({ fetch: stub.impl })
  assert.equal(rows.length, 4)
  const clean = rpcStub({ limit: 1_000_000 })
  await run({ fetch: clean.impl })
  const spans = (x: typeof stub) => x.seen.filter((c) => c.method === 'eth_getLogs').length
  assert.equal(spans(stub), spans(clean), 'no span was halved')
  const limited = rpcStub({ status: () => 429 })
  await assert.rejects(run({ fetch: limited.impl }), /429/)
  assert.ok(limited.requests() <= 5, `gave up after ${limited.requests()} requests`)
})

test('statement RPC: a request that hangs is aborted after timeoutMs', { timeout: 5_000 }, async () => {
  const hang = ((_u: string, init: { signal?: AbortSignal }) =>
    new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))) as unknown as typeof fetch
  await assert.rejects(run({ fetch: hang, timeoutMs: 50 }))
})

test('statement dates: no block time is assumed - at 0.2 s a block the window is exactly the first block >= from to the last <= to', async () => {
  const fast = (n: number) => GENESIS + Math.floor(n / 5) // 0.2 s a block: five blocks share a second
  for (const tsAt of [fast, tsOf]) {
    const stub = rpcStub({ tsAt })
    const rows = await run({ from: tsAt(B2), to: tsAt(B3), fetch: stub.impl })
    assert.deepEqual(rows.map((r) => r.tx_hash), [hash('2'), hash('3')], `pace ${tsAt === fast ? 0.2 : 2}`)
    assert.deepEqual((await run({ from: tsAt(B2) + 1, to: tsAt(B3) - 1, fetch: rpcStub({ tsAt }).impl })).map((r) => r.tx_hash), [], 'B2 and B3 just outside')
    assert.equal(rows[0]!.date, new Date(tsAt(B2) * 1000).toISOString())
  }
})

test('statement look-back: starts at the contracts\' deploy block, and a pruned node shortens it instead of failing', async () => {
  const october = { from: tsOf(B6 - 1_000), to: tsOf(B6 + 10) }
  const floor = Math.min(net.splitterDeployBlock, net.sponsoredSplitterDeployBlock, net.recurringDeployBlock)
  const stub = rpcStub()
  await run({ ...october, fetch: stub.impl })
  const lowest = Math.min(...stub.seen.filter((c) => c.method === 'eth_getLogs').map((c) => parseInt((c.params[0] as { fromBlock: string }).fromBlock, 16)))
  assert.ok(lowest >= floor, `look-back read from ${lowest}, below the deploy block ${floor}`)
  // The node keeps logs from 46,350,000: the September payment (46,300,000) is beyond it - the refund is unmatched, not an error.
  assert.deepEqual(await run({ ...october, fetch: rpcStub({ earliest: 46_350_000 }).impl }), [])
  // Kept from 46,200,000: the look-back reaches the payment.
  assert.equal((await run({ ...october, fetch: rpcStub({ earliest: 46_200_000 }).impl })).length, 1)
  // The window itself beyond what the node keeps is still an error, never a short statement.
  await assert.rejects(run({ ...october, fetch: rpcStub({ earliest: B6 }).impl }), /pruned/)
})

/* Contracts v2 beside v1: wallet W5 takes subscription charges on Recurring v1 (2% + 0.10) and RecurringV2
 * (1.5% + 0.05), PaymentsV2 one-time payments (sponsored and self-pay, the self-pay in the same transaction
 * as a v1 charge), and refunds a v2 payer. Contract addresses are test ones, named through statementOn. */
const W5 = '0x' + 'c5'.repeat(20)
const P6 = addr('6')
const P7 = '0x' + 'd7'.repeat(20)
const V2 = { ...net, paymentsV2: '0x' + 'a2'.repeat(20), paymentsV2DeployBlock: 46_400_000, recurringV2: '0x' + 'b2'.repeat(20), recurringV2DeployBlock: 46_400_010 }
const SUB1 = '0x' + '51'.repeat(32)
const SUB2 = '0x' + '52'.repeat(32)
const REF7 = '0x' + '77'.repeat(32)
const REF8 = '0x' + '78'.repeat(32)
const C1 = 46_446_000 // v1 charge 1.00 (net 0.88)
const C2 = 46_446_100 // v2 charge 1.00 (net 0.935)
const C3 = 46_446_200 // v2 sponsored payment 10.00 (net 9.85; buyer's 0.004 gas on top)
const C4 = 46_446_300 // one tx: v1 charge 1.00 and v2 self-pay 2.00 (net 1.97)
const C5 = 46_446_400 // refund 2.00 to P7 (the self-pay payer)
const settled = (amount: bigint, fee: bigint, fixed: bigint, gas: bigint, entrance: bigint, payer: string) =>
  '0x' + payer.slice(2).padStart(64, '0') + [amount, fee, fixed, gas, entrance].map(word).join('')
const V2_LOGS: Log[] = [
  log(net.recurring, [TOPICS.subscriptionCharged, SUB1, topic(P6), topic(W5)], data(0n, 880_000n, 20_000n, 100_000n, 0n), C1, '0x' + '2a'.repeat(32), 1),
  log(V2.recurringV2, [TOPICS.subscriptionCharged, SUB2, topic(P6), topic(W5)], data(0n, 935_000n, 15_000n, 50_000n, 0n), C2, '0x' + '2b'.repeat(32), 2),
  log(V2.paymentsV2, [TOPICS.paymentSettled, hash('4'), REF7, topic(W5)], settled(10_000_000n, 100_000n, 50_000n, 4_000n, 1n, P6), C3, '0x' + '2c'.repeat(32), 5),
  log(net.recurring, [TOPICS.subscriptionCharged, SUB1, topic(P6), topic(W5)], data(1n, 880_000n, 20_000n, 100_000n, 0n), C4, '0x' + '2d'.repeat(32), 3),
  log(V2.paymentsV2, [TOPICS.paymentSettled, hash('5'), REF8, topic(W5)], settled(2_000_000n, 30_000n, 0n, 0n, 0n, P7), C4, '0x' + '2d'.repeat(32), 7),
  transfer(W5, P7, 2_000_000n, C5, '0x' + '2e'.repeat(32)),
  // another merchant's v2 settlements: not W5's
  log(V2.paymentsV2, [TOPICS.paymentSettled, hash('6'), REF7, topic(OTHER)], settled(5_000_000n, 50_000n, 50_000n, 0n, 1n, P6), C3, '0x' + '2f'.repeat(32), 1),
  log(V2.recurringV2, [TOPICS.subscriptionCharged, SUB2, topic(P6), topic(OTHER)], data(0n, 935_000n, 15_000n, 50_000n, 0n), C2, '0x' + '30'.repeat(32), 1),
]
LOGS.push(...V2_LOGS)
const v2Window = { wallet: W5, from: tsOf(C1 - 10), to: tsOf(C5 + 10), rpcUrls: ['https://rpc.example'] }
const totals = (rows: StatementRow[]) => {
  const sum = (k: 'gross' | 'p2flux_fee' | 'network_fee' | 'net') => rows.reduce((t, r) => t + BigInt(r[k].replace('.', '')), 0n)
  return { gross: sum('gross'), fee: sum('p2flux_fee'), network: sum('network_fee'), net: sum('net') }
}

test('statement v1 + v2: Recurring v1, RecurringV2 and PaymentsV2 (both entrances) each once, with their own fees', async () => {
  const rows = await statementOn(V2, { ...v2Window, fetch: rpcStub().impl })
  assert.deepEqual(
    rows.map((r) => [r.kind, r.tx_hash, r.payer, r.reference, r.gross, r.p2flux_fee, r.network_fee, r.net]),
    [
      ['subscription', V2_LOGS[0]!.transactionHash, P6, SUB1, '1.000000', '0.020000', '0.100000', '0.880000'],
      ['subscription', V2_LOGS[1]!.transactionHash, P6, SUB2, '1.000000', '0.015000', '0.050000', '0.935000'],
      ['payment', V2_LOGS[2]!.transactionHash, P6, REF7, '10.000000', '0.100000', '0.050000', '9.850000'],
      ['subscription', V2_LOGS[3]!.transactionHash, P6, SUB1, '1.000000', '0.020000', '0.100000', '0.880000'],
      ['payment', V2_LOGS[4]!.transactionHash, P7, REF8, '2.000000', '0.030000', '0.000000', '1.970000'],
      ['refund?', V2_LOGS[5]!.transactionHash, P7, REF8, '-2.000000', '0.000000', '0.000000', '-2.000000'],
    ],
  )
  // gross = fee + network fee + net on every row; the buyer's gas reimbursement (0.004) is in none of them.
  assert.deepEqual(totals(rows), { gross: 13_000_000n, fee: 185_000n, network: 300_000n, net: 12_515_000n })
})

test('statement v1 + v2: v1-only and v2-only callers, and a v2 contract named twice or served twice, count each log once', async () => {
  const v1Only = await statementOn(net, { ...v2Window, fetch: rpcStub().impl })
  assert.deepEqual(v1Only.map((r) => r.net), ['0.880000', '0.880000']) // a caller without v2 fields: exactly what 0.18.0 listed
  const v2Only = await statementOn({ ...V2, recurring: V2.recurringV2, recurringDeployBlock: V2.recurringV2DeployBlock }, { ...v2Window, fetch: rpcStub().impl })
  assert.deepEqual(v2Only.map((r) => r.net), ['0.935000', '9.850000', '1.970000', '-2.000000'])
  // The same contract as v1 and v2 recurring, and a node that repeats a log: still one row per (tx, logIndex).
  LOGS.push({ ...V2_LOGS[1]! }, { ...V2_LOGS[2]! })
  try {
    const twice = await statementOn({ ...V2, recurring: V2.recurringV2 }, { ...v2Window, fetch: rpcStub().impl })
    assert.deepEqual(twice.map((r) => r.net), ['0.935000', '9.850000', '1.970000', '-2.000000'])
    const all = await statementOn(V2, { ...v2Window, fetch: rpcStub().impl })
    assert.deepEqual(totals(all).net, 12_515_000n)
    assert.equal(new Set(all.map((r) => `${r.tx_hash}:${r.kind}:${r.reference}`)).size, all.length)
  } finally {
    LOGS.splice(-2, 2)
  }
})
