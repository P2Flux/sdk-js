# Changelog

## 0.18.1 - 2026-12-21

### Fixed

- **Statements include contracts v2.** `@p2flux/sdk/statement` now also reads P2FluxRecurringV2 (subscription
  charges: same event as v1, `network_fee` is the registry's fixed fee) and P2FluxPaymentsV2 (one-time payments,
  both entrances: `gross` is the amount, `p2flux_fee` the fee, `network_fee` the fixed fee, `net` = amount - fee -
  fixed fee; the buyer's gas reimbursement is not in `gross`). Before, v2 renewals and v2 one-time payments were
  missing from statements. A wallet paid on v1 and v2 gets every settlement once.
- `StatementContracts` takes optional `paymentsV2`/`paymentsV2DeployBlock`/`recurringV2`/`recurringV2DeployBlock`;
  `NETWORKS` carries them for `base` and `base-sepolia`; `TOPICS.paymentSettled` is new. Callers without them get
  the same rows as 0.18.0.
- Each log is one row: a log a node serves twice, or a contract named twice, is counted once (by transaction hash and
  log index).

## 0.18.0 - 2026-12-20

### Added

- **One subscription setup for USDC on Base and USDT on Tron (P2F-DUAL-SUB-001).** `createSubscription` takes
  `tronRecipient` (your Tron wallet) with a `0x` recipient, where the API has dual subscriptions on. The buyer's wallet in
  the hosted checkout decides the network; renewals stay on it. `handleSubscriptionCreated` confirms the Tron signup
  of such a setup with the Base salt you stored (its Tron salt is derived from it) and checks `tronRecipient`. Without the
  option nothing changes.
- **Dual subscription links.** `createPaymentLink` sends `dual` (opt-in: the buyer's wallet picks the network) or
  `single` (implies `dual`, one subscriber in total) beside `tronRecipient` on a `subscription` link; the link's manage
  token covers its Tron subscribers too. Without either, `tronRecipient` on a subscription link changes nothing.
- **Recovery of a dual setup with its Base token.** `subscriptionBySetup` and `redeliverSubscriptionCreated` also take
  the Base setup token (`p2setup2.`) of a dual setup and ask the Tron API about its Tron subscription.

## 0.17.0 - 2026-12-18

### Added

- **USDT on Tron, through the same client.** Calls go to the Tron API (`<apiUrl>/tron` on P2Flux's hosts, or the
  new `tronApiUrl` option) when the recipient is a `T...` address or the token is Tron's (`p2t...` intents,
  setups, subscriptions and refunds; `p2l1`/`p2lm1` links by their chain id). Everything else goes to the Base
  API exactly as before. Without a known Tron API a Tron call fails with `TRON_NOT_CONFIGURED`
  (action `INVALID_REQUEST`; `charge()` returns it as a result).
- Routed: `createPayment`, `resolvePayment`, `verifyPayment` (Tron: `''` as the hash lets the API find the payment; `tx_id`
  without 0x), `recoverPayment` (Tron: verify without an id), `createSubscription` (Tron `setup` read into
  `setupToken`, the salt read from it), `handleSubscriptionCreated`, `charge`, `status`, `createPaymentLink`,
  `paymentLinkStatus`, `collectPaymentLink`, `stopPaymentLink`, `prepareRefund` / `verifyRefund` (a Tron intent
  in `{ intent, txHash }`, a Tron link payment in the new `{ manage, txHash }`; Tron `CONFIRMING` reads as
  `REFUND_CONFIRMING`),
  `webhookDeliveries`, `redeliverWebhook`, `createMerchantToken` (a `T...` wallet), `capabilities({ network })`,
  `handleNotification` (Tron `payment.paid` with `tx_id`).
- Dual merchants: `tronRecipient` on `createPayment` and `createPaymentLink` (sent as `tron_recipient` to the
  Base API).
- Base-only options on a Tron call (`gasPaymentMode`, `contractVersion`, `privatePayment`, `exchange`,
  `exchangeToleranceBps`, `confirmation`, `tronRecipient` with a `T...` recipient, `allowance`, subscription
  `returnUrl`, `sponsored`, `settlementReceipt`, a Tron capability as a refund original)
  are refused locally: `INVALID_REQUEST`, `raw.reason` `BASE_ONLY_OPTION`, `raw.options`; `charge()` returns it.
- Tron `status` fills `periodStart` / `periodEnd` (from the API's `next_charge_at`, `period` and periods);
  `capabilities({ network: 'tron' })` maps its token into `tokens` (Tron does not name the contract: `address` '').
- New: `subscriptionRegistered({ subscriptionId, network: 'tron' })`, the low-level `p2flux.tron.post(path,
  body)`, `normalizeWebhookEvent(event)`, `tronMerchantTokenMessage(...)`, type `Network`.
- New fields (all optional): `network` and `txId` on payments, verify/recover, charges, subscription setups and
  status, refunds and links; Tron extras where the API gives them (`status`, `txIds`, `paid`, `payer`, `paidAt`,
  `late` on verify; `net`, `fee`, `fixedFee`, `gasReimbursement`, `periodStart`, `periodEnd` on charges;
  `allowanceOk`, `balanceOk` on status; `transfer`, `refundedUnits`, `checkoutUrl` on a refund preparation;
  `refundedUnits`, `refundState` on a refund verification; `tronRecipient` on payments and links). On Tron answers
  `txHash` holds `0x` + the Tron id, so code reading it keeps working.
- Codes: `NETWORK_FEE_HIGH`, `TOKEN_FEE_ENABLED` (`RETRY_LATER`), `NETWORK_FEE_ABOVE_SIGNED_MAX`,
  `PAYER_PERMISSIONS_CHANGED`, `PAYER_PERMISSIONS_UNSUPPORTED` (`CUSTOMER_ACTION_REQUIRED`),
  `REFUND_PAYER_UNSUPPORTED`, `REFUND_RECORDED_ELSEWHERE` (`INVALID_REQUEST`), `EXCHANGE_NOT_SELLER` (type only),
  `TRON_NOT_CONFIGURED` (`INVALID_REQUEST`). No new action value. A Tron code this SDK does not know keeps the Tron API's action.

- Also routed (review 1): `resolveSubscription`, `openPaymentLink`, `resolveRefund`,
  `prepareSubscriptionCancellation` (Tron `revoke` call), and the exchange path (`startExchangePayment`,
  `exchangePaymentStatus`, `acceptExchangePayment`, `setExchangeSeller`, `exchangeSellerStatus`) on Tron's push
  orders. Base-only calls given a Tron token or address (`finalizeSubscription`, `subscribePaymentLink`,
  `recoverCharge`, `createAllowanceRestoreSession`, `resolveAllowanceRestore`, `submitAllowanceRestore`,
  `createCancellationSession`, `sponsorPayment`) are refused locally: `INVALID_REQUEST`, `raw.reason`
  `TRON_NOT_SUPPORTED_HERE`. A test checks every client method: a Tron value never reaches the Base API.
- `handleNotification` with `expect.linkId` confirms Tron link payments (matched by the link id in the intent).
- `normalizeWebhookEvent` keeps the event's `eventId` and `createdAt`. A Tron `recoverPayment` that found nothing
  says where the order stands in `orderStatus`. A Tron setup's `contract` is the recurring contract (from Tron
  capabilities, asked once per client).
- `verifyPayment` on Base adds the `0x` to a 64-hex transaction hash given without it.

- Same behaviour as the PHP SDK (its review 1):
  - A Tron payment still settling is `PAYMENT_CONFIRMING` / `WAIT` from `verifyPayment`, and `recoverPayment`
    reports it `found: true`, as Base does.
  - `handleNotification` answers `payment.paid` for a link paid on its other network (no `intent` in the event).
    An invoice link is confirmed from its manage view (tx + reference; `linkPayment`). Otherwise it answers
    `NEEDS_LINK_STATUS` with a `detail`: not confirmed, no throw.
  - `subscription.held` is answered like `.updated`, plus `heldReason`.
  - A direct Tron `subscription.charged` (no `link_id`) is `UNKNOWN_EVENT`, never a TypeError. A link
    subscription event without `link_id` is now `UNKNOWN_EVENT` too (it was `NOT_YOUR_ORDER`).
  - `charge()` on Tron no longer refuses `merchantRef`. It is not sent (the Tron charge takes the capability
    only), and the charge goes ahead.
  - `tron.post` takes an API path only (`/v1/...`) and throws a TypeError for anything else.

### Added: backend items A-H (dual orders, duplicates, one open refund, setups used once)

- **Duplicates of a dual order (B).** `verifyPayment` / `recoverPayment` of a `tronRecipient` order read
  `refundReference` (the order's own payment), `duplicates` (`PaymentDuplicate[]`: every other final payment, with
  its own `refundReference`) and `duplicatesIncomplete` (the other network unreadable just now: ask again). A
  losing payment's `PAYMENT_ALREADY_PROCESSED` carries its `refundReference`. Absent for Base-only orders.
- **`payment.duplicate` (B/E).** `notifyDuplicates` on `createPayment` / `createPaymentLink` (sent as
  `notify_duplicates`, echoed as `notifyDuplicates: true`). `handleNotification` answers the event as NOT a
  payment, never `confirmed`: reason `DUPLICATE_PAYMENT`, with `duplicate` once recover lists that same
  transaction (else `NOT_FOUND`; an incomplete list throws `RETRY_LATER`). A link's duplicate is a hint with `detail`.
- **Refund by reference (A).** `prepareRefund` / `verifyRefund` take `{ intent, refundReference }` (new type
  `RefundByReference`): a Base intent sends `refund_reference` (a bare Tron refund id gets the `0x` Base needs); a
  Tron intent sends its `tron:` reference as `tx_id`, and a `base:` one is refused locally (`BASE_ONLY_OPTION`).
  `RefundPreparation` / `RefundVerification` read `refundReference`.
- **One open refund (F).** New code `REFUND_IN_PROGRESS` (action `WAIT`) and `refundInProgress(err)`: the open
  refund's `reason`, `refundAmountUnits`, `expiresAt`, `reserved`, `reconcileAfter`, `refundTxId`. The same amount
  again answers the same refund token. `/v1/refunds/reserve` is the hosted refund page's own call: not wrapped.
- **Final link payments (C).** `PaymentLinkPayment.final` (a payment on the link's other network, listed only
  once final). `payment.paid` events that now carry the other network's `intent` are verified as intents.
- **A direct Tron setup is used once (D/H).** `subscriptionBySetup(setup)` (read only, never the capability) and
  `redeliverSubscriptionCreated(setup)` (merchant token / partner key; the same event again). New code
  `SETUP_ALREADY_USED` (action `INVALID_REQUEST`); `resolveSubscription` reads `used`. `handleSubscriptionCreated`
  answers an event with `duplicate_of` as `confirmed: false`, reason `DUPLICATE_SETUP_USE`, with `duplicateOf` and
  no capability. `ChargeResult` gains `reason` and `duplicateOf` (charging a duplicate: `PERMISSION_REVOKED`,
  `STOP_SUBSCRIPTION`, reason `DUPLICATE_SETUP_USE`); `subscriptionRegistered` reads `duplicateOf`.
- **The not-found window (G).** A Tron `PAYMENT_NOT_FOUND` (verify and recover) reads `window`
  (`not_started` / `open` / `closed`), `startBy`, `expiresAt`, `watchUntil`, `receivedUnits`.

- **Senior round 2 (core c1f0460).** Base: one wallet per setup - `finalizeSubscription` by another wallet throws
  `SETUP_ALREADY_USED`, `raw.reason` `SETUP_USED_BY_OTHER_WALLET` (the same wallet is answered again). Tron: the
  `duplicate` evidence block (`DuplicateSubscription`: `originalTxId`, `duplicateTxId`, `merchantReceived`,
  `refundTo`, `charges: 'blocked'`, `evidence`) on `handleSubscriptionCreated` (DUPLICATE_SETUP_USE),
  `subscriptionRegistered` and `subscriptionBySetup`. The Tron reservation `release: true` is the hosted page's own
  call: documented, not wrapped. `subscriptionBySetup` / `redeliverSubscriptionCreated` stay Tron-only (Base has
  no such endpoints).
- **Senior rounds 4 and 5 (core ade0738).** `PAYMENT_FEE_PENDING` (verify of a coin change delivery whose P2Flux fee
  is not paid; `reason` `COIN_CHANGE_FEE_NOT_PAID`, `status` `possible`) maps to action `WAIT`: the money moved,
  never ask the buyer to pay again (it was `RETRY_LATER` before). A duplicate's refund state: `refundedUnits` and
  `refundState` (`not_refunded` / `partially_refunded` / `refunded`) on `duplicates[]` of verify/recover, and the
  new `duplicates` list (`PaymentLinkDuplicate`, with `refundNeeded`) on a link's manage view. A Tron payment's
  `blockNumber` is `"0"` (no Base block): order by time (`timestamp`, the Tron `payment.paid` event's `paid_at`).
  All additive: answers without these fields read as before.

### Upgrade notes (Base merchants)

- A `T...` recipient now creates a Tron payment, subscription or link (before: the Base API refused it). With an
  `apiUrl` of your own and no `tronApiUrl`, it fails with `TRON_NOT_CONFIGURED`.
- `ChargeStatus` has new members. A `switch` on it that TypeScript checks for exhaustiveness (a `never` default)
  needs the new cases.
- Base results gain `network: 'base'` and `txId`. Code that compares whole results (`deepEqual`, snapshots) sees
  the new keys; the old keys and values are unchanged.
- `RefundOriginal` gained `{ manage, txHash }`. Code that reads `txHash` compiles as before; code that narrows the
  union assuming only `intent` and `subscription` members may need a third branch.
- A hex salt in `handleSubscriptionCreated` is accepted only for a Tron event; with a Base event it throws the
  same TypeError as before.

## 0.16.0 - 2026-11-27

### Added

- **Pay from an exchange.** `exchange` and `exchangeToleranceBps` on `createPayment` (read back as
  `exchange` / `exchangeToleranceBps`; `resolvePayment` adds `exchangeStarted`). New methods
  `startExchangePayment(intent)`, `exchangePaymentStatus(intent)`, `acceptExchangePayment({ intent, txHash,
  logIndex })` (seller: merchant token or partner key), `setExchangeSeller({ wallet, action, issuedAt?,
  signature? })`, `exchangeSellerStatus(wallet)` and `exchangeOptInMessage(chainId, wallet, action, issuedAt,
  apiUrl)`. Confirm an exchange payment with `exchangePaymentStatus`; `handleNotification` still verifies by
  transaction and does not confirm exchange events yet.

All additive; needs an API with exchange payments (an older one refuses `exchange`).

- **`subscription.created` webhook.** `createSubscription` takes `notifyUrl` and `returnUrl` (API from
  2026-11-21) and returns `checkoutValidUntil`; `handleSubscriptionCreated(rawBody, signature, { salt,
  recipient?, amountUnits?, period? })` answers the event: signature, your setup's salt, and the API's own
  reading of the reference. (This entry was missing from the 0.16.0 notes; the code shipped in v0.16.0.)

- **Contracts v2.** `contractVersion` (1 | 2) on `createPayment` and `createSubscription`, and
  `prepareAllowanceRevocation({ contractVersion: 2 })` for the RecurringV2 allowance (adds `spender`).
  `gasPaymentMode: 'auto'` on `createPayment` (v2 only). Read back: `contractVersion` on create/resolve answers,
  `fees` on `createPayment` (`feeBps`, `partnerRate`, `pendingChange` / `pendingChanges` on v2), `feeBps` and
  `pendingChange(s)` on a v2 `createSubscription`. `resolvePayment(intent, { sponsored: true })` prices the
  sponsored path of a v2 `auto` payment. New codes `SETTLED_ELSEWHERE` and `AMOUNT_BELOW_FEES` (both
  `INVALID_REQUEST`); a `valid: false` verify carries `reason` when the API gives one. Omitted, nothing is sent and
  nothing changes; needs an API with contracts v2 switched on (else `INVALID_REQUEST`, `raw.reason`
  `CONTRACTS_V2_UNAVAILABLE`).

## 0.15.0 - 2026-11-04

### Added

- **Signed webhooks.** `verifyWebhook(rawBody, header, { keys?, toleranceSec = 300, now? })` checks the
  `p2flux-signature` header (Ed25519 over `${t}.${rawBody}`, WebCrypto, no dependency) and returns the
  event, or throws `WEBHOOK_SIGNATURE_INVALID` / `WEBHOOK_TOO_OLD`. Keys default to the API's own
  (`capabilities().webhookSigningKeys`), fetched once and cached. `handleNotification` takes an optional
  `signature` (plus `keys` / `toleranceSec`) and refuses a bad one as `confirmed: false`.
- **merchant_ref.** `merchantRef` on `createPayment`, `createPaymentLink`, `createSubscription` and
  `charge(ref, { merchantRef })`; `merchantRef` / `referenceSalt` read back on create, resolve, verify,
  recover, link and subscription status, `recoverCharge`, `verifyRefund` and confirmed notifications.
  `checkMerchantRef(reference, salt, ref)` proves the commitment with a built-in Keccak-256.
- **Accounting statement**: new export `@p2flux/sdk/statement` - `statement({ wallet, from, to,
  network?, rpcUrls?, intents?, lookbackDays? })` and `toCsv(rows, 'generic' | 'xero' | 'quickbooks')`, zero
  dependencies, raw JSON-RPC; refunds of payments up to `lookbackDays` (90) before the window included;
  `statementOn(contracts, options)` for a bundle that carries one network only.
- **Webhook delivery history**: `webhookDeliveries({ intent } | { manage })` and
  `redeliverWebhook(token, eventId)`.
- **Exchange rates**: `rates({ from, to })` - ECB daily euro reference rates (USD, GBP) from `/v1/rates`.
- **Statement currencies**: `statement({ ..., currencies: ['EUR', 'GBP'], apiUrl? })` adds `value_usd`
  (USDC 1:1), `value_eur`, `value_gbp` and `rate_date`; generic CSV adds the columns, Xero/QuickBooks name
  them in the description. Same bytes as the PHP SDK.
- **Higher limits**: `createMerchantToken({ wallet, signature, issuedAt })` and `merchantTokenMessage(chainId,
  wallet, issuedAt, apiUrl)` (`apiUrl` = the API the token is for); client options `merchantToken` and `partnerKey` send the `p2flux-merchant-token` /
  `p2flux-partner-key` headers.

All additive; needs an API with these features (an older one refuses `merchant_ref`).

## 0.14.0 - 2026-10-27

### Added

- **Private payments with Hinkal** (live on the P2Flux API since 26 October 2026). `privatePayment:
  'hinkal'` on `createPayment()` and `createPaymentLink()` (`once` and `reusable`, not subscriptions) adds "Pay privately with Hinkal"
  to the hosted checkout. It comes back on the result, on `resolvePayment()` and on link terms.
- `accounting.refundable` on a verification is `false` for a payment made through a privacy service
  (its on-chain payer is that service's contract, so P2Flux will not prepare a refund); link payments
  in the manage view carry `refundable` and `screening`. Absent means refundable as before.
  (https://p2flux.com/docs/payments.html#private)

## 0.13.0 - 2026-10-22

### Added

- **Redirect checkout.** `returnUrl` on `createPayment()` and `createPaymentLink()`: after paying, the
  hosted checkout sends the buyer back with `p2flux_reference`, `p2flux_tx` and `p2flux_status` in
  the query. Every create result now carries `checkoutUrl`, the hosted page to send the buyer to.
  `resolvePayment()` and link terms report `returnUrl`. An older API leaves both out. (https://p2flux.com/docs/payments.html#return)

## 0.12.0 - 2026-10-15

### Added

- **Optional webhooks** (live on the P2Flux API since 15 October 2026). Pass `notifyUrl` (a public
  https URL) to `createPayment()` or `createPaymentLink()` and P2Flux POSTs `payment.paid`,
  `subscription.charged` or `subscription.updated` there, retrying for about 18 hours. Without it
  nothing changes. `notifyUrl` comes back on the result only when the payment or link is watched.
  (https://p2flux.com/docs/webhooks.html)
- `handleNotification(body, expect)` - confirms a notification with the API before you fulfil:
  `{ reference }` for a payment, `{ linkId, manage }` for a link. Returns `confirmed`, a `dedupeKey`
  built from the verified payment (never the event id), and throws when the answer is not final yet
  (answer 5xx; it is sent again).

## 0.11.1 - 2026-10-08

### Fixed

- Paywall helper: a refusal from P2Flux (a 429 rate limit above all) is answered with a 402 again -
  never served free through `onUnavailable: 'free'`, and never turned into a 503 for every agent
  because somebody flooded junk payment headers. Only an unreachable or failing P2Flux is
  "unavailable".

## 0.11.0 - 2026-10-08

### Added

- **Sanctions screening** (live since 7 October 2026): error codes `PAYER_SANCTIONED` (action
  `STOP_SUBSCRIPTION` - stop charging that subscription) and `RECIPIENT_SANCTIONED` (action
  `INVALID_REQUEST` - the receiving wallet is on the OFAC list; retrying gives the same answer).
  Nothing was submitted when either is returned. Show buyers a neutral message such as "This wallet
  cannot be used with P2Flux. No transaction was submitted." (https://p2flux.com/docs/errors.html#sanctions)
- `verifyPayment()` returns `screening: 'clear' | 'sanctioned' | 'unknown'` when the API sends it.
- `paymentLinkStatus()`: subscribers carry `paidCount` when the API sends it.

## 0.10.0 - 2026-10-04

### Added

- **Payment links** - `createPaymentLink(terms)`, `paymentLinkStatus({ link } | { manage })`,
  `collectPaymentLink(manage, subscriptionId)`, `stopPaymentLink(manage, subscriptionId)` and, for
  custom checkouts, `openPaymentLink(link, payer?)` and `subscribePaymentLink(link, subscriptionRef)`. Invoices paid once, fixed prices paid many
  times, and subscriptions P2Flux collects for you - no server needed.
  (https://p2flux.com/docs/payment-links.html)
- `checkoutLink('link' | 'links', token)` for the buyer's link and the merchant's overview.
- Error codes `INVALID_LINK`, `LINK_EXPIRED`, `LINK_UNAVAILABLE`, `ALREADY_SUBSCRIBED`.

## 0.9.0 - 2026-10-03

### Added

- **`checkoutLink(page, token)`** — the address that opens a checkout page (`pay`, `subscribe`,
  `cancel`, `refund`, `approve`) for a token the API issued, with the token in the fragment.
- **`checkoutUrl` option** — where buyers open the checkout. Defaults to P2Flux's hosted checkout for
  the API in use; set it when you host the checkout yourself
  (https://p2flux.com/docs/self-hosted-checkout.html). Must be https (http only for localhost).

Nothing else changed.

## 0.8.0 - 2026-10-01

### Added

- **`@p2flux/sdk/paywall`** — charge AI agents for a route over x402 without an x402 library:
  `createPaywall({ apiUrl, recipient, price })` with `express()` middleware, `wrap()` for Fetch-API
  handlers, and the framework-neutral `guard()`. Pay-per-request and prepaid balance; the payment is
  settled before the handler runs and serves one response. A separate entry point: the main client
  is unchanged and byte-identical.
- **Usage pricing** — `paywall.usage({ url, paymentHeader, maxPrice }, work)`: the agent signs for at
  most `maxPrice` (x402 `upto`), you charge what the request cost.
- Requests signed as bots (Web Bot Auth) count as agents under `agentsOnly`; an agent's prepaid
  refund request is answered with its receipt.

## 0.7.2 - 2026-09-07

Packaging, documentation and examples. **No behaviour changed**: every method keeps its name,
arguments and return shape, and `dist/` is byte-identical to a fresh build of the same source.

### Added

- **Published to npm as `@p2flux/sdk`.** Installation is `npm install @p2flux/sdk` — no git tag to
  pin. `package.json` gains the public metadata a registry page needs (homepage, bugs, keywords,
  `engines: node >=18`, `publishConfig.access`) and `sideEffects: false`, which a new test earns
  rather than assumes: importing the module is proven to leave `globalThis` untouched.
- **`docs/payment-flow.md`** — the whole merchant lifecycle in one page, including the browser half
  this SDK never sees: the checkout handshake, why `p2flux.payment.completed` is a claim, and how to
  make the paid transition happen exactly once.
- **`docs/server-and-browser.md`** — which half of a JavaScript application each thing belongs to,
  and how to keep a bearer capability out of a client bundle. `NEXT_PUBLIC_*` and its equivalents
  are named explicitly, because that is how a credential actually escapes.
- **`docs/recovery.md`**, **`docs/testing.md`**, **`docs/production-checklist.md`**, and a recipes
  section in **`docs/errors.md`** covering the situations rather than only the codes.
- **`examples/complete-payment-flow/`** — a runnable merchant integration on `node:http`: order,
  checkout handshake, repeat-safe verification, recovery fallback. It runs against a canned API, so
  no wallet, USDC or chain is involved.
- **`test/stub-api.ts`** — that canned API, exported as `startStubApi()` and runnable standalone. It
  answers `PAYMENT_CONFIRMING` for a hash starting `0xc0` and `TRANSACTION_NOT_FOUND` for one
  starting `0xbad`, so the waiting and rejection paths are reachable offline.
- **Automated documentation and example tests.** `npm test` now also runs every example against the
  canned API, drives the complete-flow demo end to end, checks that `dist/` matches a fresh build,
  and validates every documented method, option, import, snippet, link and error code against the
  source.

### Changed

- **Examples are one operation each**, all reading configuration from the environment and failing
  with the missing variable's name: `create-payment.ts`, `create-sponsored-payment.ts`,
  `verify-payment.ts`, `recover-payment.ts`, `network-fee-in-usdc.ts`, `subscription-signup.ts`,
  `charge-subscription.ts`, `recover-charge.ts`, `renewal-worker.ts`, `refund.ts`, `cancel.ts`.
  The `declare const` stubs are gone, so every example actually runs.
- **The README** leads with the first successful integration: install, a five-minute payment, the
  checkout flow, verify before fulfilling, USDC network fees, subscriptions, runtime support, then
  links. Runtime support is stated plainly: an ESM-only package that CommonJS applications can load
  with a dynamic `import()`, and a server-side client rather than a browser SDK.
- **The integration guide is split** into `getting-started`, `payment-flow`, `payments`,
  `network-fee-in-usdc`, `subscriptions`, `refunds`, `recovery`, `errors`, `testing`,
  `production-checklist` and `server-and-browser`. `docs/guide.md` is now the index.

## 0.7.1 - 2026-09-06

### Added

- `capabilities()` now returns `sponsorContracts` — the contract carrying each sponsored operation,
  which the API has always sent and this client silently dropped. A checkout holds an offer's fee
  recipient against the network's own declaration rather than against the offer itself.
- The guide has a full "Paying the network fee in USDC" section, `docs/protocol-contract.md` lists
  `capabilities()` and the sponsored accounting fields, and `examples/network-fee-in-usdc.ts` is a
  worked end-to-end example.

## 0.7.0 - 2026-09-06

Released with `payment_token` live on Base Mainnet (2026-09-06): `P2FluxSponsoredSplitter`
`0x95E18ec05D4282acB3aab7aD60325bA4EEeEa8df`, `P2FluxGasSponsor` `0xD1DDAaa301403d18fD4A23Fc69493ef48af90285`.

### Added

- **Paying the network fee in the payment currency.** `createPayment({ gasPaymentMode: 'payment_token', ... })` creates a payment a buyer can complete holding only the payment token and
  none of the chain's native currency. The buyer signs one token authorization; P2Flux sends the
  transaction and takes the quoted network cost out of that same authorization, so nothing is
  fronted on credit. The buyer is debited the price plus that network fee and nothing else - P2Flux's
  percentage fee and its fixed network fee both come out of the amount, so the merchant funds them,
  exactly as a subscription does. `resolvePayment()` carries the price and its expiry,
  `sponsorPayment({ intent, quote, payer, signature })` executes it, and `verifyPayment()` returns an
  `accounting` block naming every unit: price, P2Flux fee, network fee, fixed network fee, merchant
  net, buyer total.
- **`capabilities()`** — what a deployment actually supports, per token and per operation. Ask
  before offering a buyer the option: a token that is technically capable is not the same as a
  network P2Flux has deployed and tested, and this reports the second.
- **Zero-native-gas subscription signup.** `resolveSubscription(setupToken, { gasPaymentMode:
  'payment_token', payer })` prices the allowance transaction P2Flux would send for a customer
  holding no native currency and returns the two messages they sign; pass those to
  `finalizeSubscription(setupToken, payer, signature, sponsorship)`. The capability is minted first
  and costs nothing, so a sponsorship that fails is reported in `sponsorship.status` rather than
  thrown - the subscription exists, and the allowance is still repairable from the restore flow.
  `ALREADY_SETTLED` is a repeat of a request that already worked. The mode is asked for at resolve
  rather than at creation because the price is for one specific wallet's allowance.
- **Zero-native-gas allowance repair.** `resolveAllowanceRestore(token, 'payment_token')` returns
  the two messages a customer signs, and `submitAllowanceRestore({ ... })` carries them onto the chain.
  Passing `allowanceUnits: '0'` removes the allowance, which stops collection - it does not
  revoke the recurring authorization, which only the payer's own transaction can do.
- New error codes with actions: `PAYMENT_TOKEN_GAS_UNSUPPORTED` (fall back to native gas),
  `PAYMENT_TOKEN_GAS_QUOTE_EXPIRED` (requote and re-sign), `PAYMENT_TOKEN_GAS_UNAVAILABLE`,
  `PAYMENT_TOKEN_GAS_LIMIT_EXCEEDED`, `INVALID_GAS_QUOTE`, `INSUFFICIENT_PAYMENT_TOKEN_FOR_GAS`,
  `SPONSORED_TRANSACTION_FAILED`, `SPONSORED_PERMIT_FAILED`, `SPONSORSHIP_CONFIRMING`.

### Unchanged

- Every existing call. A payment created without `gas_payment_mode` behaves exactly as before,
  settles through the same contract, and pays the same 1% - there is no fixed network fee outside
  the new mode. Recurring economics are untouched: 2%, the existing fixed network fee, and the buyer's
  gas reimbursement, with no second fixed fee for onboarding without native currency.

## 0.6.0 - 2026-09-02

Version 0.5.0 was never published: from this release the JS and PHP SDKs share one version number,
so that "both SDKs at v0.6.0" means the same public protocol surface in both.

### Added

- **`recoverCharge(ref, periodIndex, hint?)`** — the transaction that charged one recurring period.
  `ALREADY_CHARGED` proves a period was collected and names no transaction, so a worker that lost
  the first response held a paid period it could not attribute, audit or refund (refunds start from
  the original settlement). The period index is required and exact: reconciliation is about one
  specific collection, today or in a year. `found: false` is ordinary rather than an error — there
  is no catch-up billing, so a period that was never collected is normal history — and a settlement
  still confirming keeps its hash, the same rule `recoverPayment()` follows. The optional hint is
  where your own records say you attempted the charge; it narrows the search and is never evidence.
- **`createAllowanceRestoreSession(ref)`** and **`resolveAllowanceRestore(token)`** —
  `INSUFFICIENT_ALLOWANCE` is not a dead subscription: the authorization the customer signed is
  intact and they need one `approve()`. The session names the payer, the spender, the token and the
  amount, and can neither charge nor revoke nor refund. Open `<checkout>/#/approve/<approveToken>`,
  wait for `p2flux.allowance.restored`, then charge the SAME subscription again.

## 0.4.0 - 2026-08-24

Complete public V1 parity. Every merchant/server operation the API exposes is now a first-class
typed method — the former "renewal-job surface" scoping is gone, and no raw REST calls are needed
for a normal integration. Full parity with `p2flux/p2flux-php`.

### Added

- **One-time payments**: `createPayment` (signed intent + the `pay` block a checkout needs),
  `resolvePayment` (authoritative display terms), `verifyPayment` — returning a real discriminated
  union on `valid`, so TypeScript narrows: the confirmed branch carries `txHash`, block data and
  the `settlementReceipt` (present it on a repeat verify and the API answers without re-reading
  the chain); the negative branch carries a typed `code` + `action`, because `PAYMENT_CONFIRMING`
  or `TRANSACTION_REVERTED` are verdicts about the chain, not exceptions.
- **Subscription setup**: `createSubscription` (terms + setup token + the salt that ties a
  returned capability to this checkout), `resolveSubscription` (terms + the exact EIP-712
  `typedData` the customer signs), `finalizeSubscription` (signature → the `p2s2.` charge
  capability).
- **Cancellation**: `createCancellationSession` — the browser-safe cancel token, so the charging
  capability never has to reach a customer's browser.
- **Refunds**: `resolveRefund` — what a refund token authorizes, for the page that holds it.
- **Types**: `PaymentTerms`, `PaymentIntent`, `ResolvedPayment`, `PaymentVerification`,
  `SubscriptionTerms`, `SubscriptionSetup`, `ResolvedSubscription`, `FinalizedSubscription`,
  `CancellationSession`, `ResolvedRefund`. `ChargeStatus` now carries every public API error code,
  and the local action fallback covers the codes the API ships without an `action` (dead tokens →
  `INVALID_REQUEST`, `SIGNATURE_VALIDATION_TOO_EXPENSIVE` → `CUSTOMER_ACTION_REQUIRED`,
  `TRANSACTION_NOT_FOUND` → `RETRY_LATER`).
- **Parity guard**: `test/parity.test.ts` keeps the checked-in list of all 15 public V1 merchant
  operations and fails when any stops being reachable through the SDK. The PHP SDK and
  P2Flux/core carry the same list.
- **Examples**: `one-time.ts`, `subscription-setup.ts`, `refund.ts`.

### Fixed

- **`verifyRefund()` returned `undefined` for `txHash` and `amount` on every successful refund.**
  It read `tx_hash`/`amount` — the keys the *charge* response uses — while the verify response names
  them `refund_tx_hash`/`refund_amount`. Both are now populated.

### Changed

- **`REFUND_CONFIRMING` now arrives as HTTP 409 from the API** (previously 400). No change is
  required: the check is keyed on the error code, not the status, so a confirming refund is still
  returned as a result rather than thrown, and an older deployment answering 400 behaves identically.
