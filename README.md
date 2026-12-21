# P2Flux JavaScript SDK

[![npm](https://img.shields.io/npm/v/@p2flux/sdk)](https://www.npmjs.com/package/@p2flux/sdk)
[![node](https://img.shields.io/node/v/@p2flux/sdk)](https://www.npmjs.com/package/@p2flux/sdk)

```bash
npm install @p2flux/sdk
```

Zero dependencies, TypeScript types included, ESM only. Node 18+, Deno, Bun, Cloudflare Workers.

## What P2Flux does

P2Flux takes USDC payments on Base that settle **straight to your own wallet**. There is no custody,
no payout step and no account balance: the buyer's transaction pays you directly.

It executes payments; your application keeps everything else. No scheduler, no stored orders, no
retry loops — you already have those.

- **One-time payments.** Create an intent, send the buyer to the hosted checkout, verify server-side.
- **Subscriptions.** The customer signs one authorization; your renewal job calls `charge()` when a
  period is due. The contract allows one charge per period, so retries are safe.
- **Buyers with no ETH.** Optionally, the buyer pays the network fee in USDC instead of holding the
  chain's native currency.
- **Refunds.** A plain transfer from your wallet, verified by P2Flux, which never holds the money.
- **AI agents.** `@p2flux/sdk/paywall` charges AI agents per request over x402. Live on Base mainnet.

## Five-minute payment

```ts
import { createP2Flux } from '@p2flux/sdk'

const p2flux = createP2Flux({ apiUrl: 'https://api-test.p2flux.com', timeoutMs: 30_000 })

// 1. Mint an intent on your server and store it on the order.
const payment = await p2flux.createPayment({ recipient: merchantWallet, amount: '12.50' })
order.p2fluxIntent = payment.intent

// 2. Send the buyer to the hosted checkout.
const url = `https://pay-test.p2flux.com/#/pay/${encodeURIComponent(payment.intent)}`

// 3. The checkout hands your page a transaction hash. Verify it server-side.
const verdict = await p2flux.verifyPayment(order.p2fluxIntent, txHash)
if (verdict.valid) {
  order.markPaid(verdict.txHash)
}
```

`https://api-test.p2flux.com` is Base Sepolia with faucet USDC. Production is
`https://api.p2flux.com` with real money. **There is no API key** — a payment is bound to its
recipient and amount by the buyer's own signature.

## Hosted checkout flow

The buyer pays in P2Flux's hosted checkout, which reports back to the page that opened it. This half
is plain browser JavaScript; the SDK is not involved and does not belong in a bundle.

```js
const url = `${CHECKOUT}/#/pay/${encodeURIComponent(intent)}`
const win = window.open(url, 'p2flux', 'width=460,height=680')

addEventListener('message', (event) => {
  if (event.origin !== new URL(CHECKOUT).origin) return

  if (event.data?.type === 'p2flux.ready') {
    win.postMessage({ type: 'p2flux.hello' }, new URL(CHECKOUT).origin)
  }

  if (event.data?.type === 'p2flux.payment.completed') {
    fetch('/orders/verify', {                    // hand it to your server; decide nothing here
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order: ORDER_ID, txHash: event.data.tx_hash }),
    })
  }
})
```

The intent rides in the URL fragment, which browsers never send to a server or put in `Referer`.

## Verify before fulfilling

**Webhooks are optional and never decide.** The browser message (or a webhook) says what happened; your
server's verdict is what decides. `verifyPayment()` returns a discriminated union, so TypeScript narrows it for you:

| Verdict | Meaning |
|---|---|
| `valid: true` | Settled. Mark the order paid — once, under a lock. |
| `code: 'PAYMENT_CONFIRMING'` | On chain, not deep enough. Poll the same hash; never re-ask the buyer. |
| any other `code` | This transaction does not settle this intent. |
| a thrown `P2FluxError` | Never reached a verdict. Unknown, not rejected: retry. |

Lost the hash entirely? `recoverPayment(intent)` finds the settlement from the intent alone.

### Optional webhooks

Pass `notifyUrl` (a public https URL) to `createPayment` or `createPaymentLink` and P2Flux POSTs a
`payment.paid` event there once the payment is verified on chain (subscription links:
`subscription.charged` and `subscription.updated`), retrying for about 21 hours. The notification
carries no secret - it is a hint - so confirm it before fulfilling:

```ts
// your notify endpoint: 2xx when this returns, 5xx when it throws (not final yet - it is sent again)
const result = await p2flux.handleNotification(rawBody, { reference: order.p2fluxReference })
if (result.confirmed) markOrderPaid(order, result.dedupeKey!)  // idempotent on dedupeKey, never on the event id
```

A one-time order counts once per `reference`: if it is already marked paid, a further confirmed payment of the
same `reference` is never a second sale (check `verifyPayment(...).duplicates` and refund it).

`handleNotification` asks the API again (`verifyPayment`, or the link's manage view for
subscriptions with `{ linkId, manage }`) and checks the answer is for YOUR order. If the create
response has no `notifyUrl`, the payment is not watched (the service is at capacity): keep polling as
above, exactly as without webhooks.

**Signed webhooks.** Every delivery carries `p2flux-signature: t=<unix>,kid=<id>,v1=<Ed25519>` over
`${t}.${rawBody}`, signed with P2Flux's key (public, in `capabilities().webhookSigningKeys`; no shared
secret). Check it with the raw body, before parsing:

```ts
const event = await p2flux.verifyWebhook(rawBody, req.headers['p2flux-signature'])  // throws WEBHOOK_SIGNATURE_INVALID / WEBHOOK_TOO_OLD
// or in one step: handleNotification(rawBody, { reference, signature: req.headers['p2flux-signature'] })
```

A signature proves P2Flux sent it, not that money moved: `handleNotification` still asks the API.

Answer 4xx/5xx when the reason starts with `WEBHOOK_` (`WEBHOOK_SIGNATURE_INVALID`, `WEBHOOK_TOO_OLD`),
never 2xx: the event then stays pending, is sent again and shows in the delivery history. A request
without the header (an API before the release that signs, 2026-11) leaves `signature` undefined or null and
is checked unsigned - accepted only because the API's verdict (`verifyPayment`) decides, never the body.

**Delivery history.** `webhookDeliveries({ intent })` (or `{ manage }` for a link) lists each event with
every attempt's time, HTTP status (0 = no answer) and duration, kept 7 days; `redeliverWebhook(token,
eventId)` sends a pending one now (at most 3 times per event per hour).

### Your own order number: `merchantRef`

Pass `merchantRef` (ASCII letters, digits and `. _ : / # -`, 1-64 characters) to `createPayment`,
`createPaymentLink`, `createSubscription` or `charge(ref, { merchantRef })`; it comes back on verify,
recover, link and subscription status, refunds and confirmed notifications. Send the same `merchantRef` when retrying a
charge: a charge's ref is echoed from the request (stateless), so a retry with another ref echoes that one. It is signed, not
encrypted - the buyer can read it - so never personal data. A payment's on-chain `reference` then
commits to it, provable without P2Flux - proof the payment was created with that `merchantRef`, not who
created it (anyone can create a payment to any wallet with any `merchantRef`). Whose order it is comes
from your own records (the intent or reference you stored) or `merchantRefVerified: true` (the creator
proved control of the receiving wallet with a merchant token or partner key):

```ts
const payment = await p2flux.createPayment({ recipient, amount: '25.00', merchantRef: 'INV-1042' })
checkMerchantRef(payment.reference, payment.referenceSalt!, 'INV-1042')  // true: keccak256("p2flux.merchant_ref.v1" || salt || ref)
```

### Accounting statement: `@p2flux/sdk/statement`

Every payment, subscription charge and probable refund of a wallet, read from the chain over public
JSON-RPC (no API, no key), as rows or CSV for Xero or QuickBooks. Contracts v1 and v2 are both read (splitter,
sponsored splitter, PaymentsV2, Recurring v1, RecurringV2), each settlement once:

```ts
import { statement, toCsv } from '@p2flux/sdk/statement'
const rows = await statement({ wallet, from: new Date('2026-10-01'), to: new Date('2026-11-01'), intents })
writeFileSync('october.csv', toCsv(rows, 'xero'))  // 'generic' | 'xero' | 'quickbooks'
```

`intents` (optional, decoded locally) fill `merchant_ref`. A refund is marked `refund?`: a transfer
back to a payer after their payment and no larger than what is left of it (a payment is refunded at most
up to its gross; an exact match is preferred). The payment may be up to `lookbackDays` (default 90)
before `from`: a September payment refunded in October shows on the October statement as the refund
only. The look-back never reads below the contracts' deploy block, and a public RPC that no longer keeps
its oldest blocks shortens it (a refund of an older payment is then not listed) instead of failing. Dates
map to blocks by the chain's own timestamps - no block time is assumed. `statementOn(contracts, { wallet, from, to, rpcUrls })` is the same over contracts and
endpoints you name, without the built-in network table (for a bundle that must carry one network).

`currencies: ['EUR', 'GBP']` adds `value_usd` (USDC booked as USD 1:1), `value_eur`, `value_gbp` (the
row's `net`, 2 decimals) and `rate_date` at the ECB euro reference rate of the row's day (a weekend or
holiday takes the last published day). The rates come from the API's `/v1/rates` (`apiUrl`, default
production; only dates are sent) - also as `p2flux.rates({ from, to })`. The generic CSV gets the extra
columns; Xero and QuickBooks keep their layout (amount in USD, rounded to cents half away from zero; the
exact 6-decimal gross, fees and net are in the description) and name EUR/GBP in the description.

### Redirect checkout: `returnUrl` and `checkoutUrl`

Prefer sending the buyer to P2Flux's page and getting them back over opening a window? Every create
result carries `checkoutUrl` (the hosted page for that payment or link). Pass `returnUrl` and, after
paying, the page shows a button back to your site and, for a payment it was not opened as a window
for, goes back by itself (links: the button only):

```ts
const payment = await p2flux.createPayment({ recipient, amount: '25.00', returnUrl: 'https://shop.example/order/42' })
redirect(payment.checkoutUrl!)
// the buyer comes back to https://shop.example/order/42?p2flux_reference=0x…&p2flux_tx=0x…&p2flux_status=paid
```

The return is a convenience, never proof: confirm with `verifyPayment` (or a webhook) before
fulfilling. `p2flux_status=confirming` means sent, not yet deep enough - keep checking.

Full walk-through: [The payment lifecycle](docs/payment-flow.md).

### Higher limits: `merchantToken`

Many shops behind one server address share its per-IP limits. Prove your receiving wallet once and
requests paying that wallet are counted per wallet instead (higher, still bounded):

```ts
import { createP2Flux, merchantTokenMessage } from '@p2flux/sdk'

const { chainId } = await p2flux.capabilities()
const issuedAt = Math.floor(Date.now() / 1000)
const signature = await wallet.signMessage({ message: merchantTokenMessage(chainId, recipient, issuedAt, 'https://api.p2flux.com') })
const { merchantToken } = await p2flux.createMerchantToken({ wallet: recipient, signature, issuedAt })
const merchant = createP2Flux({ apiUrl: 'https://api.p2flux.com', merchantToken })
```

The token lasts 30 days, moves no money and opens no data; a Safe signs the same text. Confirmed
partners pass `partnerKey` instead.

### Private payments with Hinkal: `privatePayment`

On Base, a payment or a `once` / `reusable` link (not a subscription) can also offer **"Pay privately with Hinkal"**: the buyer pays
from their Hinkal private balance and their own wallet does not appear on chain. You receive the same
amount, minus the same fee; the buyer pays Hinkal's fee on top. Native gas only.

```ts
const payment = await p2flux.createPayment({ recipient, amount: '25.00', privatePayment: 'hinkal' })
```

Such a payment cannot be refunded automatically: on chain the payer is Hinkal's contract. A buyer can
pay any payment through Hinkal's own app, with or without this option, so check every verification:
`accounting.refundable === false` (and `screening: 'unknown'`) means refund it by hand, to an address
the buyer gives you. [Private payments](https://p2flux.com/docs/payments.html#private)

### Contracts v2: `contractVersion`

Where the API has the v2 contracts switched on (Base Mainnet since 27 November 2026, and Base Sepolia), `contractVersion: 2` on `createPayment` or
`createSubscription` settles through them: fees come from the on-chain fee registry and are stated in the answer
(`fees` / `feeBps`, plus `pendingChange` when a change is scheduled). `gasPaymentMode: 'auto'` (v2 only) lets the
buyer pay gas in ETH or, without ETH, in USDC. Omit `contractVersion` and nothing changes. Elsewhere the API
answers `INVALID_REQUEST` with `raw.reason` `CONTRACTS_V2_UNAVAILABLE`: create it again without
`contractVersion` (v1).

v2 fees today: 1% on a one-time payment (a no-ETH payment's merchant-funded fixed fee is 0.05 USDC,
0.10 on v1), and 1.5% plus 0.05 USDC on each subscription charge (v1: 2% plus 0.10 USDC; existing
subscriptions stay on v1). When a v2 `charge()` is refused with `AMOUNT_BELOW_FEES`, the amount no
longer covers the registry's fees: stop renewing that subscription.

## Pay the network fee in USDC

A buyer holding USDC and **no ETH** can still pay. They sign a token authorization; P2Flux submits
the transaction and pays the Base network fee in ETH, and the buyer reimburses that exact cost in
USDC in the same transaction. Nothing is waived — the fee is quoted before they sign, and they pay
it in USDC rather than in ETH. USDC is never converted.

```ts
const caps = await p2flux.capabilities()                    // ask before offering it
const usdc = caps.tokens.find((token) => token.symbol === 'USDC')
const sponsored = usdc?.gasPaymentModes.includes('payment_token') ?? false

const payment = await p2flux.createPayment({
  recipient: merchantWallet,
  amount: '12.50',
  gasPaymentMode: sponsored ? 'payment_token' : 'native',
})
```

`verifyPayment()` then returns `gasPaymentMode` and an `accounting` block naming every figure in
USDC base units. Subscription signup and allowance repair take the same path from the hosted
checkout. Details, limits and contract addresses:
[Paying the network fee in USDC](docs/network-fee-in-usdc.md).

## Subscriptions

P2Flux schedules nothing. Your renewal job decides a period is due:

```ts
const result = await p2flux.charge(capability)

if (result.ok) return                             // CHARGED or ALREADY_CHARGED - the period is paid

switch (result.action) {
  case 'WAIT': break                              // confirming; the money moved
  case 'RETRY_LATER': return retryLater()
  case 'CUSTOMER_ACTION_REQUIRED': return emailCustomer(result.status)
  case 'STOP_SUBSCRIPTION': return stopBilling(result.status)
}
```

**`charge()` never throws on a payment outcome.** "The customer has no funds" is an answer, not an
error. Only transport-level surprises are exceptional, and an unreachable API says nothing about
whether the charge landed. See [Subscriptions](docs/subscriptions.md).

The `p2s2` capability it charges is a bearer credential: server-side only, encrypted at rest, never
in a browser bundle. → [Server and browser](docs/server-and-browser.md)

**Learn of the signature on your server.** The checkout window tells your page when the buyer has
signed, but only when they finish in the window your page opened. A buyer who signs in a phone
wallet's browser never reaches your page. So give every setup a `notifyUrl`: P2Flux POSTs a signed
`subscription.created` event with the subscription reference (API from 2026-11-21).

```ts
const setup = await p2flux.createSubscription({
  recipient, amount: '199.00', period: 2592000,
  merchantRef: checkoutId,                              // yours, unique per attempt
  notifyUrl: 'https://shop.example/p2flux/subscription',
  returnUrl: 'https://shop.example/thanks',             // "Back to shop.example" on a phone
})
// store setup.salt with the checkout; open a NEW setup for every attempt (valid until checkoutValidUntil)

// POST /p2flux/subscription
const r = await p2flux.handleSubscriptionCreated(rawBody, req.headers['p2flux-signature'], {
  salt: checkout.salt, recipient, amountUnits: '199000000', period: 2592000,
})
if (r.confirmed) { /* once per r.dedupeKey: store r.subscription, then charge() */ }
else if (r.reason?.startsWith('WEBHOOK_')) res.status(400)
```

`salt` is what makes the event yours: anyone can create a setup naming your wallet and your webhook.

## Payment links

No server needed: create a link once and send it by e-mail, chat or QR code.

```ts
const link = await p2flux.createPaymentLink({
  kind: 'once', // 'reusable' for a fixed price, 'subscription' with period for a plan
  recipient: process.env.P2FLUX_RECIPIENT!,
  amount: '120.00',
  label: 'Invoice 2026-041',
})
const forBuyer = p2flux.checkoutLink('link', link.link)
const forYou = p2flux.checkoutLink('links', link.manage) // private: who paid, every payment
```

An invoice link can be paid once - the contract itself refuses a second payment. Subscription links
are collected by P2Flux every period. See [Payment links](docs/payment-links.md).

## USDT on Tron

The same client takes USDT on Tron. Tron has its own API (`https://api.p2flux.com/tron`, test
`https://api-test.p2flux.com/tron`); the client picks it for you from the address or token you pass, so
there is no second client and no new required option. With an `apiUrl` of your own, set `tronApiUrl` too
(otherwise Tron calls fail with `TRON_NOT_CONFIGURED`).

```ts
const p2flux = createP2Flux({ apiUrl: 'https://api.p2flux.com', tronApiUrl: 'https://api.p2flux.com/tron' }) // tronApiUrl: this is its default
```

**Three merchant setups.**

- **Base only** - nothing changes. A `0x` recipient goes to the Base API exactly as before.
- **Tron only** - pass your `T...` address as `recipient`. No Base wallet is needed.
- **Both** - pass your `0x` address as `recipient` and your Tron address as `tronRecipient`. The buyer picks
  the network in the hosted checkout. It is one order, paid once: `verifyPayment` names the network that
  received it (`network: 'tron'` with a Tron `txId`).

```ts
const tronOnly = await p2flux.createPayment({ recipient: 'TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7', amount: '25.00', merchantRef: 'INV-1042' })
const both = await p2flux.createPayment({ recipient: '0x1111111111111111111111111111111111111111', amount: '25.00', tronRecipient: 'TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7' })
// Send the buyer to tronOnly.checkoutUrl (or p2flux.checkoutLink('pay', tronOnly.intent)).

const v = await p2flux.verifyPayment(tronOnly.intent, '') // Tron: '' lets the API find the payment
if (v.valid) fulfil(v.network, v.txId)               // v.status 'paid' | 'overpaid'
else if (v.code === 'PAYMENT_NOT_FOUND') wait(v.status) // 'waiting', 'underpaid', 'late', 'possible', ...
```

**One merchant token per client.** `merchantToken` is for one wallet. A dual merchant who needs merchant-only
calls on both networks (refunds, `subscriptionRegistered`, the exchange switch) makes one token per wallet and
one client per token:

```ts
const base = createP2Flux({ apiUrl: 'https://api.p2flux.com', merchantToken: process.env.P2FLUX_BASE_TOKEN })
const tron = createP2Flux({ apiUrl: 'https://api.p2flux.com', merchantToken: process.env.P2FLUX_TRON_TOKEN })
await tron.prepareRefund({ intent: tronOnly.intent, txHash: 'ab'.repeat(32) }, '25000000')
```

Every result now carries `network` (`'base'` or `'tron'`) and `txId`: the network's own transaction id (Tron
without `0x`). The old `txHash` stays and holds `0x` + the Tron id on Tron answers, so code that reads it keeps
working. `raw` is always the untouched API body. Base-only options (`gasPaymentMode`, `contractVersion`,
`privatePayment`, `exchange`, `confirmation`, a subscription's `allowance` and `returnUrl`) are refused on Tron
before any request: `INVALID_REQUEST` with `raw.reason` `BASE_ONLY_OPTION`
and the options named in `raw.options`. A Base-only call given a Tron token or address (`finalizeSubscription`,
`subscribePaymentLink`, `recoverCharge`, `createAllowanceRestoreSession`, `resolveAllowanceRestore`,
`submitAllowanceRestore`, `createCancellationSession`, `sponsorPayment`) is refused the same way with
`raw.reason` `TRON_NOT_SUPPORTED_HERE`; nothing Tron is ever sent to the Base API. A checkout of your own uses
`p2flux.tron.post` for Tron's finalize and link subscribe, which take the buyer's signed `start`.

**Subscriptions are per network.** A `T...` recipient creates a Tron subscription; its capability (`p2ts1...`)
is charged, read and refunded on Tron. There is no cross-network subscription: a buyer who wants to move
networks subscribes again.

```ts
const setup = await p2flux.createSubscription({ recipient: 'TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7', amount: '10.00', period: 2_592_000, notifyUrl: 'https://shop.example/p2flux' })
// setup.setupToken and setup.salt as on Base; the buyer pays period 0 when they sign.
const reg = await p2flux.subscriptionRegistered({ subscriptionId: '0x...', network: 'tron' }) // merchant token needed
const charged = await p2flux.charge(reg.subscription!) // no merchantRef on Tron (not sent); net, fee, gasReimbursement, periodStart, periodEnd
const now = await p2flux.status(reg.subscription!)     // allowanceOk, balanceOk
const cancel = await p2flux.prepareSubscriptionCancellation(reg.subscription!) // the buyer's revoke call (to, data)
```

`resolveSubscription`, `openPaymentLink` and `resolveRefund` also follow the token's network. The exchange path
(`startExchangePayment`, `exchangePaymentStatus`, `acceptExchangePayment`, `setExchangeSeller` and
`exchangeSellerStatus` with a `T...` wallet) uses Tron's push orders; turning it on for a Tron wallet needs this
client's merchant token for that wallet.

The capability reaches you in the `subscription.created` webhook (`handleSubscriptionCreated` checks it
against the setup's salt, as on Base) or from `subscriptionRegistered` (a merchant token for the receiving
wallet). Tron renewals can answer `NETWORK_FEE_HIGH` (the energy costs more than this renewal may right now:
retry later in the same period) - see [Errors](docs/errors.md).

**Payment links** work the same: a `T...` recipient makes a Tron link, `tronRecipient` a Base link that also
takes USDT. `paymentLinkStatus`, `collectPaymentLink` and `stopPaymentLink` follow the link's own network.

**Refunds.** A Tron payment is refunded on Tron. On Tron the merchant's wallet sends the USDT itself:
`prepareRefund` returns the exact `transfer` to sign (it needs a merchant token for the receiving wallet), then
`verifyRefund` checks it. `confirming: true` means wait and ask again about the same transaction.

```ts
const refund = await p2flux.prepareRefund({ intent: tronOnly.intent, txHash: 'ab'.repeat(32) }, '25000000')
// Send refund.transfer from your Tron wallet, then:
const done = await p2flux.verifyRefund({ intent: tronOnly.intent, txHash: 'ab'.repeat(32) }, '25000000', 'cd'.repeat(32))
```

A payment through a Tron link is refunded with `{ manage, txHash }` instead of the intent. `txHash` takes the
Tron id with or without `0x`.

**Dual orders: one payment, duplicates refunded.** A `tronRecipient` order is paid once. If the buyer pays it on
both networks (or twice), `verifyPayment` / `recoverPayment` answer the order's ONE payment with its
`refundReference`, and every other final payment in `duplicates` (each with its own `refundReference`;
`duplicatesIncomplete` means the other network could not be read just now - ask again). A duplicate is never a
second sale: never fulfil, never activate, never extend for it; record it once, apart from sales, as a refund due.
Refund any one payment by its reference - a dual (Base) order's Tron payment too, through the Base API, with a
client whose `merchantToken` is the Tron wallet's:

```ts
const v = await p2flux.verifyPayment(both.intent, txHash)
for (const d of v.valid ? v.duplicates ?? [] : []) recordRefundDue(d.refundReference, d.amountUnits)
const r = await tron.prepareRefund({ intent: both.intent, refundReference: 'tron:' + 'ab'.repeat(32) }, '25000000')
// Send r.transfer from the Tron wallet (or open r.checkoutUrl), then verify by the same reference:
const ok = await tron.verifyRefund({ intent: both.intent, refundReference: 'tron:' + 'ab'.repeat(32) }, '25000000', 'cd'.repeat(32))
```

`notifyDuplicates: true` on `createPayment` / `createPaymentLink` (with `notifyUrl`) also sends `payment.duplicate`
for each duplicate; `handleNotification` answers it `confirmed: false`, reason `DUPLICATE_PAYMENT`, with the
`duplicate` once the API lists it. Without the option no such event is sent.

**One open refund per payment.** Preparing again with the same amount answers the same refund token; another amount
throws `REFUND_IN_PROGRESS` (action `WAIT`): show `refundInProgress(err)` (amount, expiry, whether the refund page
reserved it), never retry blindly. Keep one refund per payment in your own records too: a transfer sent outside
P2Flux cannot be stopped.

```ts
import { refundInProgress } from '@p2flux/sdk'
```

**A direct setup makes one subscription (Base and Tron).** On Base the first wallet that signs takes the setup
(the same wallet again gets the same subscription); another wallet gets `SETUP_ALREADY_USED`, `raw.reason`
`SETUP_USED_BY_OTHER_WALLET`: make a new setup, never a second charge for a paid order. On Tron a used setup
answers `SETUP_ALREADY_USED` with the reasons in [Errors](docs/errors.md); a refused or failed signup on the hosted
page releases its hold (the page's own `release: true` call: nothing for your server). On Tron only,
`subscriptionBySetup(setup)` tells a cron what became of a setup (`subscribed` only when period 0 is paid and
confirmed; never the capability); `redeliverSubscriptionCreated(setup)` sends the same `subscription.created`
again (merchant token). If a buyer still pays a lapsed registration, that second subscription is named
`duplicateOf` the first: `handleSubscriptionCreated` answers it `confirmed: false`, reason `DUPLICATE_SETUP_USE`
(no capability), and `charge()` refuses it (`STOP_SUBSCRIPTION`). Refund its first payment; never activate it.
For that manual refund read its `duplicate` evidence (on the event, `subscriptionRegistered` and
`subscriptionBySetup(setup).duplicates[]`): `originalTxId`, `duplicateTxId`, `merchantReceived` (net, what you
received), `refundTo`; `evidence: 'incomplete'` means a null field is not known here - find the payer's period-0
transfer in your wallet's history. Keep that record as your refund evidence. Tron has no API refund for subscription
payments (Base has `{ subscription, periodIndex }`): send it from your Tron wallet.

```ts
const outcome = await p2flux.subscriptionBySetup(setup.setupToken)
if (outcome.subscribed && !outcome.duplicateOf) await p2flux.redeliverSubscriptionCreated(setup.setupToken)
```

A Tron payment not found yet names its real window: `window` (`not_started` with `startBy`, or `open` / `closed`
with `expiresAt`, `watchUntil` and `receivedUnits`). A closed window is not "never paid": a late payment is found
until `watchUntil`.

**Webhooks** from both APIs are signed with the same key, so `verifyWebhook` needs no change. Tron events carry
`network: 'tron'` and `tx_id`; `normalizeWebhookEvent(event)` gives one shape for both (`type`, `network`, `txId`,
`eventId`, `createdAt` and the event's data). It checks nothing: never fulfil from it, least of all for
`payment.duplicate` or an event carrying `duplicate_of`. Which handler answers what:

| Event | Answered by |
|---|---|
| `payment.paid` for an intent (Tron or Base) | `handleNotification(event, { reference })`, verified by the transaction |
| `payment.paid` for a Tron link | `handleNotification(event, { linkId })`: the link id inside the intent, trusted after the Tron verify |
| `payment.paid` for a link paid on its OTHER network (no `intent` in the event) | `handleNotification(event, { linkId, manage })`: an invoice is confirmed from its manage view (`linkPayment`); anything else answers `NEEDS_LINK_STATUS` (answer 2xx, reconcile with `paymentLinkStatus()`). A reusable link: count a payment on its other network only when the link view lists it with the same `reference` and transaction and `final` true, once per `reference` + transaction. |
| `payment.duplicate` (opt-in `notifyDuplicates`) | `handleNotification(event, { reference })`: never confirmed, reason `DUPLICATE_PAYMENT` - a refund due, never a sale |
| `subscription.created` | `handleSubscriptionCreated()` (with `duplicate_of`: not confirmed, `DUPLICATE_SETUP_USE`) |
| `subscription.charged` / `.updated` / `.held` of a link | `handleNotification(event, { linkId, manage })` (`.held`: `heldReason`, e.g. `NETWORK_FEE_HIGH`) |
| `subscription.charged` of a direct Tron subscription (period 0, no `link_id`) | `UNKNOWN_EVENT`: answer 2xx; use `status()` |

A Tron payment still settling (about a minute) reads as on Base: `verifyPayment` gives `PAYMENT_CONFIRMING` /
`WAIT` (Tron's `status` 'confirming' kept) and `recoverPayment` gives `found: true`. A Tron merchant token is made with
`tronMerchantTokenMessage(chainId, wallet, issuedAt, tronApiUrl)`, signed with TronLink `signMessageV2`, and
`createMerchantToken({ wallet: 'T...', ... })`. `capabilities({ network: 'tron' })` describes the Tron API.

```ts
import { normalizeWebhookEvent, tronMerchantTokenMessage } from '@p2flux/sdk'
```

For anything not wrapped, `p2flux.tron.post(path, body)` calls the Tron API with the same error handling (`path`
is an API path such as `/v1/subscriptions/finalize`, never a URL).

## Charge AI agents (x402 paywall)

AI agents pay for an API route or a page in USDC, per request, with the open x402 standard. You add
one line; P2Flux builds what the agent signs and settles what it sends — before your handler runs.

```ts
import { createPaywall } from '@p2flux/sdk/paywall'

const paywall = createPaywall({
  apiUrl: 'https://api.p2flux.com',   // https://api-test.p2flux.com for Base Sepolia
  recipient: '0xYourWallet',
  price: '0.05',                      // USDC per request, at least 0.01
})

app.get('/report', paywall.express(), (req, res) => res.json(report))              // Express
export default { fetch: paywall.wrap((request) => new Response('paid content')) }  // Workers, Bun, Hono, Next
```

- A request without payment gets `402 Payment Required` with the price; the agent pays and repeats it.
- One payment serves one response. The same payment sent again is refused.
- Agents may pay per request (P2Flux keeps 1%, at least 0.003 USDC) or from a prepaid balance with no
  transaction per request (3%). `prepaid: false` offers pay-per-request only.
- `agentsOnly: true` charges AI agents and programs only; browsers and search engines pass free.
- `paywall.guard({ url, paymentHeader, userAgent })` is the framework-neutral core.
- A request signed as a bot (Web Bot Auth, a `Signature-Agent` header) counts as an agent under
  `agentsOnly`, whatever its user agent says.
- An agent's request to take back its unused prepaid balance is answered for you (its receipt, no content).

**Usage pricing** - when a request's cost is known only after the work (tokens, rows, seconds). The
agent signs for at most `maxPrice`; you charge what it cost, at least 0.01:

```js
const result = await paywall.usage(
  { url: request.url, paymentHeader: request.headers.get('payment-signature'), maxPrice: '1' },
  async () => {
    const rows = await runQuery()
    return { amount: (rows.length * 0.001).toFixed(6), value: rows }
  },
)
if (!result.allow) return new Response(JSON.stringify(result.body), { status: result.status, headers: result.headers })
return Response.json(result.value, { headers: result.headers })
```

The work runs only after P2Flux confirmed the payment will settle. If the settlement then fails, the
result is not returned.

Money goes to your wallet; the fee is taken on chain. No account, no API key, no x402 library.
Every option, the result shape and the test-to-live checklist: [Charge AI agents](docs/paywall.md).

## Runtime support

| | |
|---|---|
| Module format | **ESM only.** No CommonJS build. |
| CommonJS apps | Can load it with a dynamic `import('@p2flux/sdk')`. |
| Node | 18 or newer |
| Other runtimes | Deno, Bun, Cloudflare Workers — anything with a global `fetch`, or pass your own |
| Browsers | **Not a browser SDK.** It is a server-side client; the buyer's experience is the hosted checkout. |
| Types | Shipped, generated from the source |

## Documentation

| | |
|---|---|
| [Getting started](docs/getting-started.md) | Install, vocabulary, configuration, environments |
| [The payment lifecycle](docs/payment-flow.md) | The whole flow, and what may mark an order paid |
| [Server and browser](docs/server-and-browser.md) | What runs where, and what must never be bundled |
| [Payments](docs/payments.md) | Intents, checkout, verification |
| [Paying the network fee in USDC](docs/network-fee-in-usdc.md) | Buyers with no ETH |
| [Subscriptions](docs/subscriptions.md) | Setup, charging, allowance repair, cancellation |
| [Refunds](docs/refunds.md) | Merchant-sent, P2Flux-verified |
| [Recovery](docs/recovery.md) | Lost payments, lost charges, ambiguous requests |
| [Errors and retries](docs/errors.md) | Every public code, with a recipe per situation |
| [Testing](docs/testing.md) | A fake `fetch`, canned answers, no crypto spent |
| [Production checklist](docs/production-checklist.md) | Before real money |
| [Payment links](docs/payment-links.md) | Invoices, fixed prices and subscriptions sent as a URL |
| [Call and result contract](docs/protocol-contract.md) | All 27 operations in one table |
| [Examples](examples/) | Runnable, one operation per file |

Full protocol docs: [p2flux.com/docs](https://p2flux.com/docs/) ·
[OpenAPI](https://p2flux.com/openapi.json)

## Examples

```bash
npm install
P2FLUX_RECIPIENT=0xYourPayoutWallet node --import tsx examples/create-payment.ts
```

Every example reads its configuration from the environment and fails with the missing variable's
name. [`examples/complete-payment-flow/`](examples/complete-payment-flow/) is a runnable merchant
integration — order, checkout handshake, repeat-safe verification — against a canned API, so no
wallet or USDC is needed.

## Scope

This client covers the **complete public V1 merchant/server API** — the same surface as the PHP SDK
(`p2flux/sdk-php`). One-time payments, verification with settlement receipts, lost-payment recovery,
subscription setup / resolve / finalize / charge / status, recurring settlement recovery,
cancellation, allowance revocation and repair, and refunds are all first-class typed methods. No raw
REST calls are needed for a normal integration. The buyer-side wallet experience is the hosted
checkout, not an SDK.

**Parity is tested, not promised.** `test/parity.test.ts` holds the checked-in list of every public
V1 operation and fails if any stops being reachable; the PHP SDK and P2Flux/core carry the same
guard.

## Testing

Your own application never needs to spend crypto to be tested. `createP2Flux()` takes a `fetch`, so
a fake replaces HTTP entirely:

```ts
const p2flux = createP2Flux({
  apiUrl: 'https://api.example',
  fetch: (async () => ({ status: 200, json: async () => ({ valid: true, tx_hash: '0xabc' }) })) as never,
})
```

Recipes for every outcome worth a test: [Testing](docs/testing.md).

This repository's own suite is offline and runs in seconds:

```bash
npm test        # client, surface, parity, dist integrity, examples, complete flow, documentation
```

## The other official SDK

PHP: `composer require p2flux/sdk-php` —
[Packagist](https://packagist.org/packages/p2flux/sdk-php) ·
[GitHub](https://github.com/P2Flux/sdk-php). Same public operations, same semantics, same security
model. The two are released independently, so their version numbers differ.

## Requirements

Node 18 or newer, or any runtime with a global `fetch`. ESM only. No runtime dependencies.

## License

MIT.
