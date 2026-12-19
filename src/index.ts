/**
 * P2Flux JS/TS SDK - a thin, dependency-free client over the complete public V1 merchant API.
 *
 * P2Flux executes payments. Your application owns the subscription lifecycle: when a renewal is
 * due, who the customer is, what happens after a failure. There is deliberately no scheduler,
 * no polling and no state here - call `charge()` from your existing renewal job.
 *
 *   const p2flux = createP2Flux({ apiUrl: 'https://api.p2flux.com' })   // production: real USDC
 *   const result = await p2flux.charge(subscriptionRef)
 *   if (result.ok) markRenewalPaid()          // covers CHARGED and ALREADY_CHARGED
 *   else if (result.action === 'STOP_SUBSCRIPTION') cancelLocally()
 *
 * Every public V1 merchant/server operation has a method here - one-time payments, verification
 * with settlement receipts, recovery, subscription setup/finalize/charge/status, cancellation,
 * allowance revocation, refunds. No raw REST calls are needed for a normal integration.
 */

import { keccak256 } from './keccak.js'

export type ChargeStatus =
  | 'CHARGED'
  | 'ALREADY_CHARGED'
  /* The money moved and the chain has not settled yet. Not a failure and not a success: change
   * nothing, keep the period open, and ask again in a few seconds. Never send a second charge. */
  | 'CONFIRMING'
  | 'PAYMENT_CONFIRMING'
  /* Refunds. A refund is a transfer the MERCHANT's wallet makes directly to the buyer - P2Flux
   * verifies it and never performs it, so these describe evidence rather than an action taken.
   * REFUND_CONFIRMING is a waiting state exactly like PAYMENT_CONFIRMING: poll the same hash. */
  /* Recovery. PAYMENT_NOT_FOUND is a statement about one block height, never a permanent one:
   * the contract does not enforce an intent's expiry, so a slow wallet can still settle after it
   * and a later call will find the payment. Never record it as "never paid". */
  | 'PAYMENT_NOT_FOUND'
  | 'PAYMENT_RECOVERY_INCONSISTENT'
  | 'RECOVERY_UNAVAILABLE'
  | 'REFUNDED'
  | 'REFUND_CONFIRMING'
  | 'REFUND_AMOUNT_INVALID'
  | 'REFUND_WRONG_MERCHANT'
  | 'REFUND_TRANSACTION_MISMATCH'
  | 'REFUND_ORIGINAL_PAYMENT_INVALID'
  | 'INVALID_REFUND_TOKEN'
  | 'REFUND_TOKEN_EXPIRED'
  | 'NOT_DUE'
  | 'INSUFFICIENT_BALANCE'
  | 'INSUFFICIENT_ALLOWANCE'
  | 'PERMISSION_REVOKED'
  | 'SUBSCRIPTION_EXPIRED'
  | 'INVALID_SUBSCRIPTION'
  | 'INVALID_REQUEST'
  | 'AMOUNT_OUT_OF_BOUNDS'
  | 'PERIOD_OUT_OF_BOUNDS'
  | 'RPC_ERROR'
  | 'RELAYER_ERROR'
  | 'TRANSACTION_REVERTED'
  | 'INTERNAL_ERROR'
  | 'NETWORK_ERROR'
  // Infrastructure protection: the request was turned away before any money could move, so the
  // subscription is untouched and the call is safe to repeat.
  | 'RATE_LIMITED'
  | 'CONCURRENCY_LIMIT'
  // Gas could not be priced, or moved above what this subscription authorized. Nothing was spent
  // and nothing about the subscription changed: the charge waits for better conditions.
  | 'GAS_TOO_HIGH'
  | 'GAS_QUOTE_UNAVAILABLE'
  | 'GAS_FEE_TOO_HIGH'
  /* Operator-side limits, not payment outcomes: refused before anything was broadcast, so nothing
   * was spent and the subscription is untouched. Retry later; there is nothing a customer can do
   * about a gas spike or an exhausted relayer budget. */
  | 'RELAYER_TX_COST_TOO_HIGH'
  | 'RELAYER_BUDGET_EXCEEDED'
  | 'RELAYER_NOT_READY'
  /* The service is at its own capacity - not this caller's fault and not permanent. Distinct from
   * RATE_LIMITED, which is per caller: this one means come back shortly, not "you asked too often". */
  | 'RPC_BUSY'
  /* Paying the network fee in the payment token. The first four are answers about what P2Flux can
   * do right now and cost nothing; the last three describe an attempt that reached the chain and
   * moved no money, because the fee and the operation it funds settle together or not at all. */
  | 'PAYMENT_TOKEN_GAS_UNSUPPORTED'
  | 'PAYMENT_TOKEN_GAS_UNAVAILABLE'
  | 'PAYMENT_TOKEN_GAS_QUOTE_EXPIRED'
  | 'PAYMENT_TOKEN_GAS_LIMIT_EXCEEDED'
  | 'INVALID_GAS_QUOTE'
  | 'INSUFFICIENT_PAYMENT_TOKEN_FOR_GAS'
  | 'SPONSORED_TRANSACTION_FAILED'
  | 'SPONSORED_PERMIT_FAILED'
  | 'SPONSORSHIP_CONFIRMING'
  /* Token validity. A capability that is malformed, expired or presented to the wrong endpoint
   * never becomes valid: fix the integration, do not retry the call. */
  | 'INVALID_INTENT'
  | 'INTENT_EXPIRED'
  | 'INVALID_REFERENCE'
  /* Payment links: a link this deployment did not sign, one past its date, a kind not offered (or
   * its contract replaced, or the subscription store full), and a wallet already subscribed. */
  | 'INVALID_LINK'
  | 'LINK_EXPIRED'
  | 'LINK_UNAVAILABLE'
  | 'ALREADY_SUBSCRIBED'
  /* Sanctions screening (no KYC): the paying wallet is on the U.S. OFAC list or restricted by the
   * token issuer - stop charging it; or the merchant's receiving wallet is on the OFAC list - nothing
   * can be created for or sent to it. Nothing was submitted in either case. */
  | 'PAYER_SANCTIONED'
  | 'RECIPIENT_SANCTIONED'
  | 'INVALID_SETUP_TOKEN'
  | 'SETUP_TOKEN_EXPIRED'
  | 'INVALID_CANCEL_TOKEN'
  | 'CANCEL_TOKEN_EXPIRED'
  | 'TERMS_MISMATCH'
  /* Verification verdicts: statements about the chain, delivered as `valid: false` codes. */
  | 'PERMISSION_NOT_FOUND'
  | 'TRANSACTION_NOT_FOUND'
  | 'PAYMENT_ALREADY_PROCESSED'
  /* Contracts v2: these exact terms were settled through ANOTHER P2Flux contract (v1 or v2). Not paid:
   * treat it as a duplicate or unrelated settlement. Nothing more is offered for this order. */
  | 'SETTLED_ELSEWHERE'
  /* RecurringV2: at the current registry rates the amount no longer covers the fees, so P2Flux cannot run
   * the charge. The subscription is still valid: raise the price or have the payer sign again. */
  | 'AMOUNT_BELOW_FEES'
  | 'WRONG_SPENDER'
  | 'WRONG_TOKEN'
  | 'INVALID_EXTRA_DATA'
  /* Finalize: the customer's signature could not be accepted as presented. */
  | 'INVALID_SIGNATURE'
  | 'SIGNATURE_VALIDATION_TOO_EXPENSIVE'
  | 'UNSUPPORTED_SIGNATURE_FORMAT'
  /* Signed webhooks (verifyWebhook): the `p2flux-signature` header does not verify against a P2Flux
   * key, or was made more than `toleranceSec` from now. Never retryable as it stands. */
  | 'WEBHOOK_SIGNATURE_INVALID'
  | 'WEBHOOK_TOO_OLD'
  /* USDT on Tron (P2FluxTronRecurring renewals). The energy price is above what this renewal may cost, or
   * Tether switched on a transfer fee: nothing was sent, ask again later in the same period. A payer whose
   * account permissions changed (or are of a kind the contract cannot check) must subscribe again. */
  | 'NETWORK_FEE_HIGH'
  | 'NETWORK_FEE_ABOVE_SIGNED_MAX'
  | 'TOKEN_FEE_ENABLED'
  | 'PAYER_PERMISSIONS_CHANGED'
  | 'PAYER_PERMISSIONS_UNSUPPORTED'
  /* Tron refunds: the payer is a contract (nothing to send back to), or the refund transfer is already
   * recorded for another payment. A merchant action without a merchant token for the receiving wallet. */
  | 'REFUND_PAYER_UNSUPPORTED'
  | 'REFUND_RECORDED_ELSEWHERE'
  | 'EXCHANGE_NOT_SELLER'
  /* A Tron token or address was used with an apiUrl that has no known Tron API: set `tronApiUrl`. */
  | 'TRON_NOT_CONFIGURED'
  /* This payment already has an open refund (another amount, another tab, a page sending it): show its terms
   * (`refundInProgress(err)`), never retry blindly. Refunds are one open at a time per payment. */
  | 'REFUND_IN_PROGRESS'
  /* A direct (non-link) subscription setup makes one subscription only. Base: `raw.reason` SETUP_USED_BY_OTHER_WALLET
   * (another wallet signed it first; make a new setup). Tron, also after it ended: none (used), SETUP_RESERVED
   * (`retry_after`), FIRST_PAYMENT_SEEN (paid, being activated), RESERVATION_LAPSED. */
  | 'SETUP_ALREADY_USED'
  /* verifyPayment: a coin change delivery whose P2Flux fee is not paid (`reason` COIN_CHANGE_FEE_NOT_PAID, `status`
   * possible). The money moved: never ask the buyer to pay again; the seller decides (WAIT). */
  | 'PAYMENT_FEE_PENDING'

export type MerchantAction =
  | 'SUCCESS'
  /* Distinct from RETRY_LATER on purpose: nothing went wrong, so a customer is told the payment
   * arrived and is confirming - not that it failed. */
  | 'WAIT'
  | 'RETRY_LATER'
  | 'CUSTOMER_ACTION_REQUIRED'
  | 'STOP_SUBSCRIPTION'
  | 'INVALID_REQUEST'

/** Which network, and so which P2Flux API, an answer is about: USDC on Base or USDT on Tron. */
export type Network = 'base' | 'tron'

export type ChargeResult = {
  status: ChargeStatus
  /** True for CHARGED and ALREADY_CHARGED - both mean "this period is paid". */
  ok: boolean
  /** True when the period was already collected by an earlier call. Retries are safe. */
  alreadyPaid: boolean
  action: MerchantAction
  /** Safe to try the identical call again later. Never true for terminal outcomes. */
  retryable: boolean
  txHash?: string
  amount?: string
  subscriptionId?: string
  periodIndex?: number
  /** ISO timestamp: the earliest the next period can be charged. */
  nextPeriodAt?: string
  /** The charge's own merchant_ref (`charge(ref, { merchantRef })`), else the subscription's, when the API echoes one. */
  merchantRef?: string
  /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
  merchantRefVerified?: boolean
  network?: Network
  /** The network's own transaction id: Base the 0x hash, Tron the 64 hex digits without 0x (`txHash` is `0x` + it). */
  txId?: string
  /** Tron renewals: what the charge settled (decimal USDT) and the period it paid for (ISO). */
  net?: string
  fee?: string
  fixedFee?: string
  gasReimbursement?: string
  periodStart?: string
  periodEnd?: string
  /** The API's reason for a refusal, e.g. DUPLICATE_SETUP_USE with PERMISSION_REVOKED (STOP_SUBSCRIPTION). */
  reason?: string
  /** Tron: this subscription is a second one of the same setup (`duplicateOf` = the first): never renewed. */
  duplicateOf?: string
  /** The raw API body, for logging or fields added after this SDK was written. */
  raw: Record<string, unknown>
}

export type SubscriptionStatus = {
  active: boolean
  revoked: boolean
  expired: boolean
  due: boolean
  chargedThisPeriod: boolean
  subscriptionId: string
  periodIndex: number | null
  periodStart: string | null
  periodEnd: string | null
  nextPeriodAt: string | null
  allowanceUnlimited: boolean
  /** Present when created with `merchantRef`. */
  merchantRef?: string
  /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
  merchantRefVerified?: boolean
  network?: Network
  /** Tron: whether the payer's allowance and balance cover one renewal now (Tron has no unlimited flag: `allowanceUnlimited` is false). */
  allowanceOk?: boolean
  balanceOk?: boolean
  raw: Record<string, unknown>
}

/** Calldata for the customer's own wallet to send. P2Flux cannot revoke wallet authority. */
export type PreparedTransaction = {
  chainId: number
  to: string
  data: string
  description: string
  payer?: string
  /** `prepareAllowanceRevocation({ contractVersion: 2 })`: 2 and the RecurringV2 contract the allowance is removed from. */
  contractVersion?: 2
  spender?: string
  /** Tron: `to` is the recurring contract (base58), `data` the ABI call. */
  network?: Network
}

/**
 * Another final payment of the same order - paid on both networks (a `tronRecipient` order), or twice. It is money
 * to refund, never a second sale: record it apart from sales, once (on `refundReference`), and never fulfil for it.
 */
export type PaymentDuplicate = {
  network: Network
  /** Base: the 0x hash. Tron: the id without 0x (a coin change payment: its Base hash). */
  txId: string
  /** What arrived (6 decimals) and its units. */
  amount: string
  amountUnits: string
  /** Unix seconds the payment was made. */
  at: number
  /** Refund it by this alone: `prepareRefund({ intent, refundReference }, units)`. Absent for a coin change payment. */
  refundReference?: string
  coinChange?: true
  /** 0.17+ API: what P2Flux has recorded as refunded so far (units), and the state. `refunded` = nothing more is due. */
  refundedUnits?: string
  refundState?: DuplicateRefundState
}

export type DuplicateRefundState = 'not_refunded' | 'partially_refunded' | 'refunded'

/** A duplicate payment in a link's manage view (an invoice paid by a second wallet or on both networks). */
export type PaymentLinkDuplicate = PaymentLinkPayment & {
  /** False once its refund is recorded in full (0.17+ API); older APIs always say true. */
  refundNeeded: boolean
  refundedUnits?: string
  refundState?: DuplicateRefundState
}

/**
 * An order that can be paid on both networks (`tronRecipient`): verify and recover answer its ONE payment (the
 * first final one, either network) with that payment's `refundReference`, and every other final payment in
 * `duplicates`. `duplicatesIncomplete`: the other network could not be read just now - ask again later (never a
 * guess). Absent for a Base-only order.
 */
export type OrderPayments = {
  refundReference?: string
  duplicates?: PaymentDuplicate[]
  duplicatesIncomplete?: true
}

/**
 * Tron, a payment not found yet: its real window. `not_started` - the buyer never opened the page (`startBy`: the
 * last moment one can be opened; no window time exists yet). `open` / `closed` with `expiresAt` (the real end,
 * extended after a partial payment), `watchUntil` (a late payment is still found until then) and `receivedUnits`
 * once something arrived. A late or partial payment stays discoverable: a closed window is not "never paid".
 */
export type PaymentWindow = {
  window?: 'not_started' | 'open' | 'closed'
  startBy?: number
  expiresAt?: number
  watchUntil?: number
  receivedUnits?: string
}

/**
 * Which settlement is being refunded: a one-time payment, or one period of a subscription.
 *
 * Identifiers only. The payer, the merchant, the token and the refundable maximum are all derived
 * from the chain by P2Flux - a caller cannot name any of them, which is what stops a refund call
 * from being a way to send money to an address of your choosing.
 */
export type RecoveredPayment = {
  /** True when a settling transaction exists on chain and was located. */
  found: boolean
  /** The transaction that settled this intent. Present whenever `found`. */
  txHash?: string
  /** True only once that transaction is settled to the required depth. */
  valid: boolean
  /** `PAYMENT_CONFIRMING` while it is still settling, `PAYMENT_NOT_FOUND` when nothing has. */
  status?: ChargeStatus
  action: MerchantAction
  amount?: string
  /** The block the answer was computed at. A not-found is only true as of this height. */
  asOfBlock?: string
  /** Present when the intent was created with `merchantRef`; `referenceSalt` proves it (`checkMerchantRef`). */
  merchantRef?: string
  /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
  merchantRefVerified?: boolean
  referenceSalt?: string
  network?: Network
  txId?: string
  /** Tron, not found: where the order stands - `none`, `waiting`, `underpaid` (wait for the rest), `late`, `possible` (yours to accept). */
  orderStatus?: string
  raw: Record<string, unknown>
} & OrderPayments & PaymentWindow

/**
 * The settlement of one recurring period, recovered from the chain.
 *
 * `found: false` is ordinary rather than an error: there is no catch-up billing, so a period that
 * was never collected is a normal history, and a later period having been charged says nothing
 * about an earlier one. Like a recovered payment, a miss is a statement about one block height.
 */
export type RecoveredCharge = {
  found: boolean
  subscriptionId?: string
  periodIndex?: number
  /** The transaction that charged this exact period. Present whenever `found`. */
  txHash?: string
  blockNumber?: string
  payer?: string
  recipient?: string
  netUnits?: string
  feeUnits?: string
  networkFeeUnits?: string
  /** net + fee + networkFee: the amount the authorization signed for. Check it against your order. */
  amountUnits?: string
  status?: ChargeStatus
  action: MerchantAction
  /** Only on a miss. The head this answer was computed at. */
  asOfBlock?: string
  /** Present when the API echoes the charge's (or subscription's) merchant_ref. */
  merchantRef?: string
  /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
  merchantRefVerified?: boolean
  raw: Record<string, unknown>
}

/** Where your own records say a charge was attempted. Narrows the search; never evidence. */
export type ChargeRecoveryHint = { attemptedAt?: number; block?: number }

/**
 * A session for restoring the token allowance one subscription needs.
 *
 * The narrowest token P2Flux issues: it cannot charge, cannot revoke and cannot refund. Open
 * `<checkout>/#/approve/<approveToken>`.
 */
export type AllowanceRestoreSession = {
  approveToken: string
  expiresAt: number
  payer: string
  subscriptionId: string
  raw: Record<string, unknown>
}

/** What an allowance-restore session authorizes - for the browser holding it. */
export type AllowanceRestoreTerms = {
  gasPaymentMode?: GasPaymentMode
  /** Present only when the repair is sponsored: what the customer pays for the transaction. */
  sponsorshipQuote?: NetworkFeeQuote
  chainId: number
  token: string
  /** The recurring contract. Never a value the page was opened with. */
  spender: string
  payer: string
  subscriptionId: string
  /** The signed amount plus the gas reimbursement the next charge may add. */
  requiredUnits: string
  /** What to approve, in base units; null means unlimited. The setup's own mode, kept on repair. */
  approveUnits: string | null
  expiresAt: number
  raw: Record<string, unknown>
}

export type RefundOriginal =
  | { intent: string; txHash: string }
  | { subscription: string; txHash: string; periodIndex?: number }
  /* Tron: a payment link's manage token with the payment's transaction id. A Tron payment's own intent uses the
   * first form. Every member keeps `txHash` (with or without 0x on Tron), so code reading it still compiles. */
  | { manage: string; txHash: string }

/**
 * One payment of an order named by its refund reference (`base:0x<hash>` or `tron:<id>`, from verify/recover's
 * `refundReference` or a `duplicates[]` entry) - the way to refund a dual order's Tron payment or any duplicate
 * without touching the order's own payment. Sent to the API of the intent: a Base intent's `tron:` payment is
 * prepared on the Base API with this client's `merchantToken` being the TRON wallet's token (server side only).
 * A Tron intent takes its own `tron:` references (sent as its `tx_id`).
 */
export type RefundByReference = { intent: string; refundReference: string }

/** `REFUND_IN_PROGRESS`: the payment's open refund, as the API names it. Show it; do not prepare another. */
export type OpenRefund = {
  /** REFUND_EXECUTING (a page is sending it, or the chain is still read), REFUND_CONFIRMING, REFUND_SENT_UNRECORDED (Base), REFUND_SENT_UNVERIFIED (Tron). */
  reason?: string
  refundAmountUnits?: string
  /** Unix seconds the open refund's token expires. */
  expiresAt?: number
  /** A refund page reserved it: its transfer may already be sent. */
  reserved: boolean
  /** Once expired: not released before this (unix seconds), and only if the chain shows nothing sent. */
  reconcileAfter?: number
  /** Its transfer, when one was found (Base 0x hash; Tron id without 0x). */
  refundTxId?: string
  raw: Record<string, unknown>
}

/**
 * The open refund behind a `REFUND_IN_PROGRESS` error from `prepareRefund`, else null. A repeat of the SAME amount
 * answers the same refund token instead (no error); another amount gets this. Show it to the admin (amount, expiry,
 * whether a page reserved it) - never prepare a second refund around it.
 */
export function refundInProgress(err: unknown): OpenRefund | null {
  if (!(err instanceof P2FluxError) || err.status !== 'REFUND_IN_PROGRESS') return null
  const r = err.raw
  const tx = r.refund_tx_id ?? r.refund_tx_hash
  return {
    ...(typeof r.reason === 'string' ? { reason: r.reason } : {}),
    ...(typeof r.refund_amount_units === 'string' ? { refundAmountUnits: r.refund_amount_units } : {}),
    ...(typeof r.expires_at === 'number' ? { expiresAt: r.expires_at } : {}),
    reserved: r.reserved === true,
    ...(typeof r.reconcile_after === 'number' ? { reconcileAfter: r.reconcile_after } : {}),
    ...(typeof tx === 'string' ? { refundTxId: tx } : {}),
    raw: r,
  }
}

export type RefundPreparation = {
  /**
   * Short-lived capability for the merchant's BROWSER, to be put in the checkout fragment.
   *
   * Do not store it. Reconciliation later uses `verifyRefund` with the original settlement, which
   * needs no token - keeping this one alive to work around its expiry would only add a secret at
   * rest without buying anything.
   */
  refundToken: string
  chainId: number
  token: string
  /** The wallet that received the original payment. The only wallet that may send this refund. */
  merchant: string
  /** The wallet that paid. The only possible recipient. */
  payer: string
  /** The commercial amount of the original payment - the refundable maximum. */
  originalAmount: string
  originalAmountUnits: string
  refundAmount: string
  refundAmountUnits: string
  expiresAt: number
  network?: Network
  /**
   * Tron: the exact USDT transfer the merchant's wallet signs and sends (base58 addresses, units). Nothing
   * else refunds this payment. Then call `verifyRefund` with its transaction id.
   */
  transfer?: { from: string; contract: string; function: string; to: string; amountUnits: string }
  /** Tron: what was refunded of this payment before this one. */
  refundedUnits?: string
  /** Tron: the hosted refund page for this refund, when the API names one. */
  checkoutUrl?: string
  /** Echoed for a refund prepared by a `tron:` refund reference. */
  refundReference?: string
  raw: Record<string, unknown>
}

export type RefundVerification = {
  /** True only once the refund transfer is settled to the configured depth. */
  refunded: boolean
  /** True while the transfer exists but has not settled. Poll the SAME hash; never send another. */
  confirming: boolean
  status: ChargeStatus
  action: MerchantAction
  txHash?: string
  amount?: string
  /** Present when the original payment was created with `merchantRef`. */
  merchantRef?: string
  /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
  merchantRefVerified?: boolean
  network?: Network
  txId?: string
  /** Tron: everything refunded of the payment so far, and whether that is all of it. */
  refundedUnits?: string
  refundState?: 'refunded' | 'partially_refunded'
  /** When the API echoes the refund reference the refund was verified by. */
  refundReference?: string
  raw: Record<string, unknown>
}

/** Wire shape: `txHash` is `tx_hash`, `refundReference` is `refund_reference`; the settlement key stays whatever the caller passed. */
const refundBody = (original: RefundOriginal | RefundByReference): Record<string, unknown> => {
  const { txHash, periodIndex, refundReference, ...rest } = original as {
    txHash?: string
    periodIndex?: number
    refundReference?: string
    intent?: string
    subscription?: string
  }
  return {
    ...rest,
    ...(txHash === undefined ? {} : { tx_hash: txHash }),
    ...(refundReference === undefined ? {} : { refund_reference: refundReference }),
    ...(periodIndex === undefined ? {} : { period_index: periodIndex }),
  }
}

/** A Tron payment's refund: its own intent or the link's manage token, and the payment's `tx_id` (no 0x). */
const tronOriginal = (original: RefundOriginal | RefundByReference) => {
  const o = original as { intent?: string; manage?: string; subscription?: string; refundReference?: unknown }
  // Tron refunds name the payment (intent) or the link (manage); a renewal's capability is not one.
  if (tronToken(o.subscription)) throw new P2FluxError('INVALID_REQUEST', 'INVALID_REQUEST', { error: 'INVALID_REQUEST', reason: 'BASE_ONLY_OPTION', options: ['subscription'], detail: 'not available on Tron: subscription (refund a Tron payment by its intent, or a link payment by its manage token)' })
  const tron = tronToken(o.intent ?? o.manage)
  /* The Tron API names a payment by its tx_id: a `tron:` reference is exactly that. A `base:` one (a Tron order's
   * Base payment) has no Tron route: refused here, nothing sent. */
  if (tron && o.refundReference !== undefined && !(typeof o.refundReference === 'string' && /^tron:[0-9a-f]{64}$/.test(o.refundReference))) {
    throw new P2FluxError('INVALID_REQUEST', 'INVALID_REQUEST', { error: 'INVALID_REQUEST', reason: 'BASE_ONLY_OPTION', options: ['refundReference'], detail: 'not available on Tron: a refund reference other than tron:<id> (a Base payment is refunded through the Base API)' })
  }
  return tron
}
const tronRefundBody = (original: RefundOriginal | RefundByReference): Record<string, unknown> => {
  const o = original as { intent?: string; manage?: string; txHash?: string; refundReference?: string }
  return {
    ...(o.intent === undefined ? {} : { intent: o.intent }),
    ...(o.manage === undefined ? {} : { manage: o.manage }),
    tx_id: o.refundReference === undefined ? bareTx(o.txHash ?? '') : o.refundReference.slice('tron:'.length),
  }
}

/** Terms for a one-time payment: who gets paid, and how much USDC (decimal string, "12.50"). */
/**
 * How the buyer pays the chain's network fee.
 *
 * `native` is what has always happened: the buyer sends the transaction and pays gas in the chain's
 * own currency. `payment_token` lets a buyer who holds only the payment token pay - P2Flux sends the
 * transaction and the buyer reimburses the quoted network cost in that same token, plus a flat gas
 * service fee. Ask `capabilities()` before offering it; not every network and token supports it.
 */
export type GasPaymentMode = 'native' | 'payment_token'

/**
 * Which P2Flux contracts settle an order. Omit it (or 1) for the v1 contracts, unchanged. 2 uses the v2
 * contracts (fees from the on-chain fee registry), only where the API has them switched on - else
 * `INVALID_REQUEST` with `raw.reason` `CONTRACTS_V2_UNAVAILABLE`.
 */
export type ContractVersion = 1 | 2

/** A fee change the v2 fee registry has scheduled (`effectiveAt` unix seconds). */
export type PendingFeeChange = {
  feeBps: number
  fixedNetworkFeeUnits: string
  partnerRate: boolean
  effectiveAt: number
}

/** How long a payment must sit on chain before it counts as paid: standard (~6 s), fast (<1 s), safe (~100 s). */
export type ConfirmationLevel = 'standard' | 'fast' | 'safe'

/** A link's fee mode: as a payment's, or `auto` (the buyer's wallet decides: ETH when it has some, else USDC) - the default for links the hosted page creates. */
export type LinkGasPaymentMode = GasPaymentMode | 'auto'

export type PaymentTerms = {
  recipient: string
  amount: string
  /**
   * Omit for `native`. Existing integrations keep their current behaviour and fees exactly. `auto` (with
   * `contractVersion: 2` only): the buyer pays gas in ETH when they have it, else in USDC.
   */
  gasPaymentMode?: GasPaymentMode | 'auto'
  /** Optional: 2 settles through the v2 contracts (see `ContractVersion`). Omit for v1. */
  contractVersion?: ContractVersion
  /**
   * Optional webhook: a public https URL P2Flux POSTs a `payment.paid` event to once this payment is
   * verified on chain. Omit it and nothing changes. Answer it with `handleNotification`.
   */
  notifyUrl?: string
  /**
   * Optional: where the hosted checkout sends the buyer after paying (https; http on the test network
   * only). The buyer arrives with `p2flux_reference`, `p2flux_tx` and `p2flux_status` (`paid` or
   * `confirming`) in the query. A convenience, never proof: confirm with `verifyPayment` or a webhook.
   */
  returnUrl?: string
  /**
   * Optional, Base only: also offer the buyer "Pay privately with Hinkal" on the hosted checkout (paid
   * from the buyer's Hinkal private balance). Settlement and fees to you are unchanged; such a payment
   * cannot be refunded automatically (`refundable: false`). Native gas only.
   */
  privatePayment?: 'hinkal'
  /**
   * Optional: your own order or invoice number, echoed by verify, recover, webhooks and refunds.
   * ASCII letters, digits and `. _ : / # -`, 1-64 characters (no spaces, no `@`). Signed, not
   * encrypted: the buyer can read it, so never personal data. The on-chain reference then commits to
   * it (`referenceSalt`, `checkMerchantRef`). Needs an API with merchant_ref (older ones refuse it).
   */
  merchantRef?: string
  /**
   * Optional: also let the buyer pay from an exchange (withdraw USDC on Base straight to `recipient`, the
   * price plus unique cents). The amount may have at most 2 decimals. Needs the recipient's opt-in
   * (`setExchangeSeller`) or a merchant token / partner key, else `EXCHANGE_NOT_ENABLED`. Confirm such a
   * payment with `exchangePaymentStatus`, not `verifyPayment` (there is no single transaction).
   */
  exchange?: boolean
  /** With `exchange`: how much less than the exact amount still counts once the seller accepts it, 0-500 bps. */
  exchangeToleranceBps?: number
  /**
   * Optional: how long the payment must sit on chain before it counts as paid. `standard` (default, about 6 s),
   * `fast` (under 1 s: quicker, but a rare network reorg in that second could still undo it - use it where a mistake
   * is cheap to reverse), `safe` (about 100 s: for high value). Signed into the payment; the buyer cannot change it.
   * Needs an API with confirmation levels (older ones refuse the field).
   */
  confirmation?: ConfirmationLevel
  /**
   * Optional, a Base `recipient` only: the same merchant's Tron address (`T...`). The hosted checkout then lets
   * the buyer pay USDC on Base or USDT on Tron; it is one order, paid once, and verify names the network.
   * A Tron-only merchant passes its `T...` address as `recipient` instead (no Base wallet needed).
   */
  tronRecipient?: string
  /**
   * Optional, with `notifyUrl` and `tronRecipient`: also send `payment.duplicate` when the order receives another final
   * payment besides its own (paid on both networks, or twice). `handleNotification` answers it as NOT a payment
   * (never `confirmed`): refund it by its `refundReference`. Omit it and no such event is ever sent.
   */
  notifyDuplicates?: boolean
}

/** What one sponsored operation will cost the buyer, and how long the price stands. */
export type NetworkFeeQuote = {
  /** The price the buyer accepts and pays. Not a measurement of gas used. */
  quotedNetworkFeeUnits: string
  /** The ceiling that price may not exceed. */
  maxNetworkFeeUnits: string
  /**
   * The fixed network fee on a one-time payment, in base units. Zero outside one-time payments.
   *
   * MERCHANT-funded: it comes out of the amount, like the percentage fee, and is paid to the gas
   * treasury - the same arrangement a subscription has. It is not part of `buyerTotalUnits`; a
   * buyer is debited the price plus the quoted network fee and never a P2Flux fee on top.
   */
  fixedNetworkFeeUnits: string
  /** Price plus fees plus the payment itself, for a one-time payment. */
  buyerTotalUnits?: string
  quotedAt: number
  expiresAt: number
  /** Opaque; hand it back to `sponsorPayment` unchanged. */
  quote: string
  raw: Record<string, unknown>
}

/** Every unit of a settled payment, read from the chain. */
export type PaymentAccounting = {
  paymentUnits: string
  paymentFeeUnits: string
  networkFeeUnits: string
  /** Merchant-funded, out of the amount. Not part of `buyerTotalUnits`. */
  fixedNetworkFeeUnits: string
  merchantNetUnits: string
  buyerTotalUnits: string
  payer?: string
  /**
   * `false` when the payment came through a privacy service (e.g. Hinkal): on chain the payer is that
   * service's contract, so P2Flux will not prepare a refund - return it to an address the buyer gives
   * you. Absent means refundable as usual (and on older API builds).
   */
  refundable?: false
}

export type PaymentIntent = {
  /** Signed capability for this exact payment. Put it in the checkout link fragment: `#/pay/<intent>`. */
  intent: string
  /** The on-chain payment reference (bytes32) the settlement will carry. */
  reference: string
  amount: string
  /** Unix seconds. Expiry stops a payment being STARTED; it never makes a settlement unverifiable. */
  expiresAt: number
  /** What a checkout needs to call the splitter. Nothing secret. */
  pay: {
    chainId: number
    splitter: string
    token: string
    recipient: string
    amountUnits: string
    reference: string
  }
  /** Present when the payment was created with `notifyUrl`. */
  notifyUrl?: string
  /** Present when the payment was created with `returnUrl`. */
  returnUrl?: string
  /** Present when the payment offers "Pay privately with Hinkal". */
  privatePayment?: 'hinkal'
  /**
   * P2Flux's hosted payment page for this payment (pay.p2flux.com): send the buyer here. Absent from
   * older APIs. A self-hosted checkout builds its own address with `checkoutLink()` instead.
   */
  checkoutUrl?: string
  /** Present when created with `merchantRef`, with the salt that proves `reference` commits to it (`checkMerchantRef`). */
  merchantRef?: string
  /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
  merchantRefVerified?: boolean
  referenceSalt?: string
  /** Present (true) when the payment also allows paying from an exchange. */
  exchange?: boolean
  exchangeToleranceBps?: number
  /** 2 when created with `contractVersion: 2`. */
  contractVersion?: 2
  /** The fee split in base units, when the API states it. v2 adds the registry rate and any scheduled change. */
  fees?: PaymentFees
  network?: Network
  /** Echoed when created with `tronRecipient`. */
  tronRecipient?: string
  /** Present (true) when `notifyDuplicates` was accepted (with a webhook). */
  notifyDuplicates?: true
  raw: Record<string, unknown>
}

export type PaymentFees = {
  paymentFeeUnits: string
  fixedNetworkFeeUnits: string
  merchantNetUnits: string
  /** v2 only. */
  feeBps?: number
  partnerRate?: boolean
  /** v2 only, when the registry has a change scheduled: the nearest one, and all of them. */
  pendingChange?: PendingFeeChange
  pendingChanges?: PendingFeeChange[]
}

/** The authoritative terms a checkout should display, read back from an intent. */
export type ResolvedPayment = {
  recipient: string
  amount: string
  amountUnits: string
  token: string
  splitter: string
  chainId: number
  reference: string
  expiresAt: number
  /** How many confirmations a verify will wait for; null when the API leaves it to its default. */
  confirmationsRequired: number | null
  /** `auto` only on a v2 payment created with it. */
  gasPaymentMode: GasPaymentMode | 'auto'
  /** 2 for a v2 payment. */
  contractVersion?: 2
  /** Present only in `payment_token` mode: what the buyer will pay for the network, and until when. */
  networkFeeQuote?: NetworkFeeQuote
  /** Present when the payment carries a return URL. */
  returnUrl?: string
  /** Present when the payment offers "Pay privately with Hinkal". */
  privatePayment?: 'hinkal'
  /** Present when created with `merchantRef`. */
  merchantRef?: string
  /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
  merchantRefVerified?: boolean
  /** Present (true) when the payment also allows paying from an exchange. */
  exchange?: boolean
  exchangeToleranceBps?: number
  /** Present (true) once an exchange transfer was seen: show that state, never offer a wallet payment too. */
  exchangeStarted?: boolean
  network?: Network
  raw: Record<string, unknown>
}

/** The result of asking P2Flux to settle a payment the buyer funded with a signature. */
export type SponsoredPaymentResult = {
  /** `SUBMITTED` once it is mined; `CONFIRMING` while its fate is still unknown - never re-send. */
  status: 'SUBMITTED' | 'CONFIRMING'
  txHash: string
  reference: string
  networkFeeUnits: string
  fixedNetworkFeeUnits: string
  buyerTotalUnits: string
  /** What the transaction actually cost P2Flux, for reconciliation. The buyer paid the quote. */
  nativeGasSpentWei?: string
  blockNumber?: string
  raw: Record<string, unknown>
}

/**
 * ECB euro reference rates (`rates()`): units of USD and GBP per 1 EUR, per calendar day. A day the ECB
 * did not publish carries the last published day's rates, named in `rateDate`.
 */
/**
 * An exchange payment as P2Flux records it (`startExchangePayment`, `exchangePaymentStatus`,
 * `acceptExchangePayment`). `paid` and `overpaid` are final; `late` waits for the seller's decision.
 */
export type ExchangePaymentStatus = 'none' | 'waiting' | 'confirming' | 'paid' | 'overpaid' | 'underpaid' | 'late' | 'expired'
export type ExchangePayment = {
  reference: string
  status: ExchangePaymentStatus
  chainId?: number
  token?: string
  /** The seller's own address: where the buyer sends. */
  recipient?: string
  /** Exactly what must arrive: the price plus the unique cents. */
  amount?: string
  amountUnits?: string
  priceUnits?: string
  toleranceBps?: number
  /** End of the window, unix seconds. */
  expiresAt?: number
  receivedUnits?: string
  missingUnits?: string
  extraUnits?: string
  confirmationsRequired: number | null
  txHashes: string[]
  /** Other amounts seen at the seller's address while the order was open. Never counted unless accepted. */
  possible: { amount: string; amountUnits: string; at: number }[]
  /** End of the late watch, unix seconds. */
  watchUntil?: number
  raw: Record<string, unknown>
}
export type ExchangeOptInAction = 'enable' | 'disable'
export type ExchangeSeller = { wallet: string; exchangeEnabled: boolean; raw: Record<string, unknown> }

/** From `createMerchantToken()`: send `merchantToken` as `createP2Flux({ merchantToken })`. */
export type MerchantToken = { merchantToken: string; wallet: string; expiresAt: number; raw: Record<string, unknown> }

export type Rates = {
  source: 'ECB'
  base: 'EUR'
  /** Unix seconds: when P2Flux last downloaded the rates from the ECB. */
  fetchedAt: number
  rates: Record<string, { USD: number; GBP: number; rateDate: string }>
}

/** What a deployment can actually do, per token and per operation. */
export type Capabilities = {
  chainId: number
  network?: string
  nativeCurrency?: string
  supported: boolean
  tokens: {
    address: string
    symbol: string
    decimals: number
    gasPaymentModes: GasPaymentMode[]
    fixedNetworkFeeUnits: string
    operations: Record<string, boolean>
    /**
     * The contract that carries each sponsored operation, or null where it is not offered.
     *
     * A checkout holds an offer's fee recipient against this rather than against the offer itself:
     * the network's own declaration, from a different endpoint than the one that made the offer.
     */
    sponsorContracts: Record<string, string | null>
    /** Revoking a recurring authorization is always the payer's own transaction. */
    zeroNativeRevoke: boolean
  }[]
  /** The public keys webhooks are signed with (see `verifyWebhook`). Absent when the API sends no webhooks, and on older APIs. */
  webhookSigningKeys?: WebhookSigningKey[]
  raw: Record<string, unknown>
}

/** One Ed25519 key P2Flux signs webhooks with: `publicKey` is the raw 32 bytes, base64url. */
export type WebhookSigningKey = { kid: string; alg: 'Ed25519'; publicKey: string }

/** The answer of `handleSubscriptionCreated`. */
export type SubscriptionCreatedResult = {
  confirmed: boolean
  eventId: string
  type: string
  reason?: string
  /** The subscription id: act once per subscription, however often it is announced. */
  dedupeKey?: string
  /** The reference `charge()` needs. Store it with your order. */
  subscription?: string
  subscriptionId?: string
  payer?: string
  allowance?: 'ready' | 'confirming' | 'unconfirmed' | 'failed'
  allowanceReady?: boolean
  merchantRef?: string
  network?: Network
  /**
   * Tron, reason DUPLICATE_SETUP_USE: this subscription is a SECOND one of your setup (its buyer paid a lapsed
   * registration anyway) - `duplicateOf` is the first. Never activate or extend anything for it, and never charge
   * it (the API refuses): refund its first payment by hand and flag it to the admin. `duplicate` (newer APIs) names
   * the original and duplicate transactions, `merchantReceived` and `refundTo`; also in `subscriptionBySetup(setup)`.
   */
  duplicateOf?: string
  duplicate?: DuplicateSubscription
}

export type VerifyWebhookOptions = {
  /** kid -> base64url public key. Default: the API's own, from `capabilities()`, fetched once and cached. */
  keys?: Record<string, string>
  /** How far the signature's time may be from now, in seconds. Default 300. */
  toleranceSec?: number
  /** Unix seconds, for tests. Default: the clock. */
  now?: number
}

/**
 * A verification verdict - a real discriminated union, so `if (result.valid)` narrows.
 *
 * `valid: false` is a 200-level ANSWER, not an exception: `PAYMENT_CONFIRMING` while the
 * transaction settles (ask again in a few seconds), `TRANSACTION_REVERTED` / `TERMS_MISMATCH` /
 * `WRONG_TOKEN` and friends when the transaction does not pay this intent. Only a broken request
 * or the API being unreachable throws.
 */
export type PaymentVerification =
  | ({
      valid: true
      txHash: string
      reference?: string
      amount?: string
      blockNumber?: string
      blockHash?: string
      /**
       * Sealed proof of this CONFIRMED verdict, valid ~10 minutes. Present it on a repeat verify of
       * the same intent + hash and the API answers without re-reading the chain. Store it only as a
       * short-lived optimization - never as the payment record.
       */
      settlementReceipt?: string
      /**
       * Every unit of this payment, read off the chain. Present on a sponsored settlement, where a
       * merchant reconciles what it funded against what the buyer paid; absent on older API builds.
       */
      accounting?: PaymentAccounting
      gasPaymentMode?: GasPaymentMode
      /**
       * Sanctions screening of the wallet that paid (and the one that signed) against the U.S. OFAC
       * list: `sanctioned` - the payment stays valid, but P2Flux will not prepare a refund to that
       * wallet; `unknown` - no list was loaded at that moment. Absent on older API builds.
       */
      screening?: 'clear' | 'sanctioned' | 'unknown'
      /** Present when the intent was created with `merchantRef`; `referenceSalt` proves it (`checkMerchantRef`). */
      merchantRef?: string
      /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
      merchantRefVerified?: boolean
      referenceSalt?: string
      /** The network that received the payment (a dual merchant's Base order can be paid on Tron). */
      network?: Network
      /** The network's own transaction id (Tron: without 0x; `txHash` is then `0x` + it). */
      txId?: string
      /** Tron: `paid` or `overpaid`; every transaction that paid it, what arrived, from whom and when. */
      status?: string
      txIds?: string[]
      paid?: string
      payer?: string
      paidAt?: number
      late?: boolean
      raw: Record<string, unknown>
    } & OrderPayments)
  | ({
      valid: false
      code: ChargeStatus
      /** Local guidance for the code: WAIT means poll the same hash, INVALID_REQUEST means stop. */
      action: MerchantAction
      /** Extra detail where the API gives one, e.g. `UNRELATED_SETTLEMENT_SAME_REFERENCE` with `INVALID_REFERENCE`. */
      reason?: string
      network?: Network
      /** Tron, with PAYMENT_NOT_FOUND: where the order stands (`none`, `waiting`, `underpaid`, `late`, `possible`...). */
      status?: string
      /** PAYMENT_ALREADY_PROCESSED of a dual order's other payment (Tron answers): that payment's own refund reference. */
      refundReference?: string
      raw: Record<string, unknown>
    } & PaymentWindow)

/** Terms for a subscription: USDC per period, period length in seconds, optional end (unix). */
/**
 * How much ERC-20 allowance the hosted checkout asks the customer's wallet for.
 *
 *   'unlimited'     one approval for the life of the subscription. The default.
 *   'until_end'     enough for every period up to `end`; needs an end date.
 *   { periods: N }  enough for N charges (1..1200); your restore flow asks again after that.
 *
 * Whatever you choose, the allowance only reaches the recurring contract, which moves nothing the
 * customer's signed authorization does not permit. The mode bounds how much a broken contract
 * could ever reach, at the cost of a wallet prompt when it runs out.
 */
export type AllowanceMode = 'unlimited' | 'until_end' | { periods: number }

export type SubscriptionTerms = {
  recipient: string
  amount: string
  period: number
  end?: number
  /** Standing allowance the checkout asks for. Omit for unlimited. */
  allowance?: AllowanceMode
  /** Your own order/invoice number (`MERCHANT_REF`: ASCII letters, digits and `. _ : / # -`, 1-64; signed, not encrypted - the buyer can read it, so never personal data). Needs an API with merchant_ref. */
  merchantRef?: string
  /**
   * Optional webhook (public https): the moment the buyer signs, P2Flux POSTs a signed `subscription.created` event
   * there with the subscription reference - from any device. USE IT: the checkout window's own message reaches your
   * page only when the buyer finishes in the window your page opened, not in a phone wallet's browser. Answer it with
   * `handleSubscriptionCreated`. Refused (429) when your daily webhook budget is used up. API from 2026-11-21.
   */
  notifyUrl?: string
  /**
   * Optional: a checkout running alone shows "Back to <your host>" after signing, with `p2flux_subscription` (the
   * public id) and `p2flux_status` (`authorized` | `approval_needed` | `expired`). It proves nothing: act on the webhook.
   */
  returnUrl?: string
  /** Optional: 2 uses RecurringV2 (renewal fee from the fee registry, at least 1 USDC per period). Omit for v1. */
  contractVersion?: ContractVersion
  /**
   * Optional, with a `0x` recipient (P2F-DUAL-SUB-001, where the API has it on): your USDT wallet on Tron as well. ONE setup
   * and ONE Subscribe button: the buyer's wallet in the hosted checkout decides - an EVM wallet subscribes in USDC on Base,
   * TronLink alone in USDT on Tron, at the same price; renewals stay on that network. Refused when the Tron side would
   * refuse these terms (`raw.reason` TRON_SIDE_REFUSED: at least 1 USDT, its period limits) - send it again without it for
   * a Base-only setup. A Tron signup's first period is paid at signup: never charge period 0 of a `network: 'tron'`
   * subscription. Pass the same wallet as `tronRecipient` to `handleSubscriptionCreated`.
   */
  tronRecipient?: string
}

export type SubscriptionSetup = {
  /** Signed setup token. Put it in the checkout link fragment: `#/subscribe/<setup_token>`. */
  setupToken: string
  /** Unix seconds - the window the customer has to authorize. */
  expiresAt: number
  chainId: number
  /** The recurring contract the customer will authorize. Read from the API, never hard-coded. */
  contract: string
  amount: string
  /** Ties a returned capability back to THIS checkout - compare before attaching it to an order. */
  salt: string
  /** Unix seconds until which the hosted checkout lets this setup be signed (about 15 minutes). Create a new setup for every attempt. */
  checkoutValidUntil?: number
  /** Echoed when the API accepted them. */
  notifyUrl?: string
  returnUrl?: string
  /** Present when created with `merchantRef`. */
  merchantRef?: string
  /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
  merchantRefVerified?: boolean
  /** v2 only: 2, the registry's renewal fee, and any fee change it has scheduled. */
  contractVersion?: 2
  feeBps?: number
  pendingChange?: PendingFeeChange
  pendingChanges?: PendingFeeChange[]
  /** P2F-DUAL-SUB-001: the Tron wallet of a dual setup, as the API stored it. */
  tronRecipient?: string
  network?: Network
  raw: Record<string, unknown>
}

/** The authoritative terms plus the exact EIP-712 payload the customer's wallet signs. */
export type ResolvedSubscription = {
  recipient: string
  amount: string
  amountUnits: string
  period: number
  start: number
  end: number
  token: string
  chainId: number
  contract: string
  salt: string
  maxGasReimbursement: string
  feeBps: number
  networkFee: string
  networkFeeUnits: string
  networkFeeEstimate: string | null
  expiresAt: number
  typedData: Record<string, unknown>
  /** 2 for a RecurringV2 setup (its `typedData` domain is "P2FluxRecurring" version "2"). */
  contractVersion?: 2
  /** Only when resolved in `payment_token` mode: what the customer signs instead of approving. */
  sponsorship?: SubscriptionSponsorship
  /** Present when created with `merchantRef`. */
  merchantRef?: string
  /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
  merchantRefVerified?: boolean
  /** Tron: `contract` is the spender to approve (base58); `start` and `typedData` only when resolved with a payer. */
  network?: Network
  /** Tron: this setup already made a subscription (`state` 'activated'): nothing to sign or pay - SETUP_ALREADY_USED. A new subscription needs a new setup. */
  used?: { subscriptionId: string; state: string }
  raw: Record<string, unknown>
}

/** Period 0 of a direct Tron subscription (paid by the buyer at signup): never charge it again. */
export type SetupFirstCharge = {
  txId: string
  /** `0x` + txId. */
  txHash: string
  amount?: string
  net?: string
  fee?: string
  fixedFee?: string
  gasReimbursement?: string
}

/**
 * Tron: the evidence for refunding a duplicate subscription by hand (P2Flux moves nothing; charges of it are refused).
 * `evidence: 'incomplete'`: found paid on chain only - a null field is not known here: look the payer's period-0
 * transfer up in the merchant wallet's history.
 */
export type DuplicateSubscription = {
  originalSubscriptionId: string
  /** The original's period-0 transaction (Tron id). */
  originalTxId: string | null
  /** This duplicate's own period-0 transaction (Tron id): the payment to refund. */
  duplicateTxId: string | null
  /** What the merchant actually received for it (net, after P2Flux's fee). */
  merchantReceived: string | null
  /** The wallet to send the refund to (the duplicate's payer). */
  refundTo: string
  charges: 'blocked'
  evidence: 'complete' | 'incomplete'
}

/** The `duplicate` evidence block of a Tron answer or event; undefined when absent. */
const duplicateOf = (d: unknown): DuplicateSubscription | undefined => {
  if (!d || typeof d !== 'object') return undefined
  const x = d as Record<string, unknown>
  const opt = (v: unknown) => (typeof v === 'string' ? v : null)
  return {
    originalSubscriptionId: x.original_subscription_id as string,
    originalTxId: opt(x.original_tx_id),
    duplicateTxId: opt(x.duplicate_tx_id),
    merchantReceived: opt(x.merchant_received),
    refundTo: x.refund_to as string,
    charges: 'blocked',
    evidence: x.evidence === 'complete' ? 'complete' : 'incomplete',
  }
}

/** One subscription a direct Tron setup made (`subscriptionBySetup`). */
export type SetupSubscription = {
  subscriptionId: string
  state: 'pending' | 'active' | 'ended'
  /** Only with a merchant token (or partner key). */
  payer?: string
  start?: number
  nextChargeAt?: number
  firstCharge?: SetupFirstCharge | null
  /** A second subscription of the same setup: refund it, never activate or renew it. */
  duplicateOf?: string
  /** With `duplicateOf`: the original and duplicate transactions, what you received, whom to refund. */
  duplicate?: DuplicateSubscription
}

/** `subscriptionBySetup`: the outcome of a direct Tron setup. Never the capability. */
export type SubscriptionBySetup = {
  network: 'tron'
  /** Period 0 paid AND confirmed. Mark the signup paid only when true and `duplicateOf` is absent. */
  subscribed: boolean
  /** `none`: a live setup nobody signed yet; `unknown`: expired and no records left (see retention). */
  state: 'none' | 'pending' | 'active' | 'ended' | 'unknown'
  subscriptionId?: string
  payer?: string
  start?: number
  nextChargeAt?: number
  firstCharge?: SetupFirstCharge | null
  duplicateOf?: string
  duplicate?: DuplicateSubscription
  duplicates?: SetupSubscription[]
  merchantRef?: string
  merchantRefVerified?: boolean
  /** Unix seconds the setup token expired or expires. */
  setupExpiresAt: number
  raw: Record<string, unknown>
}

/** The by-setup fields of one subscription; nothing when absent. */
const setupSubscriptionOf = (b: Record<string, unknown>) => {
  const f = b.first_charge as Record<string, unknown> | null | undefined
  return {
    ...(typeof b.subscription_id === 'string' ? { subscriptionId: b.subscription_id } : {}),
    ...(typeof b.payer === 'string' ? { payer: b.payer } : {}),
    ...(typeof b.start === 'number' ? { start: b.start } : {}),
    ...(typeof b.next_charge_at === 'number' ? { nextChargeAt: b.next_charge_at } : {}),
    ...(f === null
      ? { firstCharge: null }
      : f && typeof f === 'object'
        ? {
            firstCharge: {
              txId: f.tx_id as string,
              txHash: (f.tx_hash ?? `0x${f.tx_id as string}`) as string,
              ...(typeof f.amount === 'string' ? { amount: f.amount } : {}),
              ...(typeof f.net === 'string' ? { net: f.net } : {}),
              ...(typeof f.fee === 'string' ? { fee: f.fee } : {}),
              ...(typeof f.fixed_fee === 'string' ? { fixedFee: f.fixed_fee } : {}),
              ...(typeof f.gas_reimbursement === 'string' ? { gasReimbursement: f.gas_reimbursement } : {}),
            },
          }
        : {}),
    ...(typeof b.duplicate_of === 'string' ? { duplicateOf: b.duplicate_of } : {}),
    ...(duplicateOf(b.duplicate) ? { duplicate: duplicateOf(b.duplicate)! } : {}),
  }
}

export type FinalizedSubscription = {
  /**
   * The charge capability (`p2s2.`). The ONE thing your system stores per subscription -
   * encrypted at rest, never in a URL or a log. Everything else is reconstructed from the chain.
   */
  subscription: string
  subscriptionId: string
  amount: string
  period: number
  end?: number
  /**
   * Only when a sponsorship was sent. The subscription exists whatever this says: the capability is
   * minted from a signature that costs nothing, and an allowance that did not get set is repairable
   * from the restore flow. `ALREADY_SETTLED` is a repeat of a request that already worked.
   */
  sponsorship?: {
    status: 'SETTLED' | 'SPONSORSHIP_CONFIRMING' | 'ALREADY_SETTLED' | 'FAILED'
    txHash?: string
    code?: string
    raw: Record<string, unknown>
  }
  raw: Record<string, unknown>
}

export type CancellationSession = {
  /** Short-lived token safe to hand to the customer's BROWSER: `#/cancel/<cancel_token>`. */
  cancelToken: string
  expiresAt: number
  subscriptionId: string
  payer: string
  raw: Record<string, unknown>
}

/** A refund token read back by the browser holding it - what a cancel/refund page displays. */
export type ResolvedRefund = {
  chainId: number
  token: string
  merchant: string
  payer: string
  amount: string
  amountUnits: string
  expiresAt: number
  network?: Network
  raw: Record<string, unknown>
}

export class P2FluxError extends Error {
  constructor(
    readonly status: ChargeStatus,
    readonly action: MerchantAction,
    readonly raw: Record<string, unknown> = {},
  ) {
    super(status)
    this.name = 'P2FluxError'
  }
}

const ACTIONS: Record<string, MerchantAction> = {
  CHARGED: 'SUCCESS',
  ALREADY_CHARGED: 'SUCCESS',
  CONFIRMING: 'WAIT',
  PAYMENT_CONFIRMING: 'WAIT',
  PAYMENT_NOT_FOUND: 'RETRY_LATER',
  PAYMENT_RECOVERY_INCONSISTENT: 'RETRY_LATER',
  RECOVERY_UNAVAILABLE: 'RETRY_LATER',
  REFUNDED: 'SUCCESS',
  REFUND_CONFIRMING: 'WAIT',
  REFUND_AMOUNT_INVALID: 'INVALID_REQUEST',
  REFUND_WRONG_MERCHANT: 'INVALID_REQUEST',
  REFUND_TRANSACTION_MISMATCH: 'INVALID_REQUEST',
  REFUND_ORIGINAL_PAYMENT_INVALID: 'INVALID_REQUEST',
  INVALID_REFUND_TOKEN: 'INVALID_REQUEST',
  REFUND_TOKEN_EXPIRED: 'INVALID_REQUEST',
  NOT_DUE: 'RETRY_LATER',
  INSUFFICIENT_BALANCE: 'CUSTOMER_ACTION_REQUIRED',
  INSUFFICIENT_ALLOWANCE: 'CUSTOMER_ACTION_REQUIRED',
  PERMISSION_REVOKED: 'STOP_SUBSCRIPTION',
  SUBSCRIPTION_EXPIRED: 'STOP_SUBSCRIPTION',
  INVALID_SUBSCRIPTION: 'INVALID_REQUEST',
  INVALID_REQUEST: 'INVALID_REQUEST',
  // Permanent: the amount or period is outside what the terms can express. Fix the request, do not
  // retry it - the fallback used to call these retryable, which reads as an outage to a merchant.
  AMOUNT_OUT_OF_BOUNDS: 'INVALID_REQUEST',
  PERIOD_OUT_OF_BOUNDS: 'INVALID_REQUEST',
  RPC_ERROR: 'RETRY_LATER',
  RELAYER_ERROR: 'RETRY_LATER',
  TRANSACTION_REVERTED: 'RETRY_LATER',
  INTERNAL_ERROR: 'RETRY_LATER',
  NETWORK_ERROR: 'RETRY_LATER',
  RATE_LIMITED: 'RETRY_LATER',
  CONCURRENCY_LIMIT: 'RETRY_LATER',
  GAS_TOO_HIGH: 'RETRY_LATER',
  GAS_QUOTE_UNAVAILABLE: 'RETRY_LATER',
  GAS_FEE_TOO_HIGH: 'RETRY_LATER',
  RELAYER_TX_COST_TOO_HIGH: 'RETRY_LATER',
  RELAYER_BUDGET_EXCEEDED: 'RETRY_LATER',
  RELAYER_NOT_READY: 'RETRY_LATER',
  RPC_BUSY: 'RETRY_LATER',
  /* The API ships no `action` for these, so this local fallback is what a merchant sees. A dead or
   * mismatched token never becomes valid by retrying - all of them are integration errors. */
  INVALID_INTENT: 'INVALID_REQUEST',
  INTENT_EXPIRED: 'INVALID_REQUEST',
  INVALID_REFERENCE: 'INVALID_REQUEST',
  INVALID_SETUP_TOKEN: 'INVALID_REQUEST',
  SETUP_TOKEN_EXPIRED: 'INVALID_REQUEST',
  INVALID_CANCEL_TOKEN: 'INVALID_REQUEST',
  CANCEL_TOKEN_EXPIRED: 'INVALID_REQUEST',
  TERMS_MISMATCH: 'INVALID_REQUEST',
  PERMISSION_NOT_FOUND: 'INVALID_REQUEST',
  INVALID_SIGNATURE: 'INVALID_REQUEST',
  UNSUPPORTED_SIGNATURE_FORMAT: 'INVALID_REQUEST',
  WRONG_SPENDER: 'INVALID_REQUEST',
  WRONG_TOKEN: 'INVALID_REQUEST',
  INVALID_EXTRA_DATA: 'INVALID_REQUEST',
  // A settled intent cannot settle twice; retrying will not change the answer.
  PAYMENT_ALREADY_PROCESSED: 'INVALID_REQUEST',
  SETTLED_ELSEWHERE: 'INVALID_REQUEST',
  // The merchant's price to fix - never STOP_SUBSCRIPTION, the subscription itself is still valid.
  AMOUNT_BELOW_FEES: 'INVALID_REQUEST',
  // The transaction may still be propagating or mining - the same question can have a new answer.
  TRANSACTION_NOT_FOUND: 'RETRY_LATER',
  /* The customer's contract wallet costs more to validate than the API will spend. Only the
   * customer can fix that, by authorizing from an ordinary wallet. */
  SIGNATURE_VALIDATION_TOO_EXPENSIVE: 'CUSTOMER_ACTION_REQUIRED',
  /* Paying the network fee in the payment token. Unsupported is a fact about the deployment, so it
   * is INVALID_REQUEST rather than something to wait out - fall back to native gas. An expired quote
   * needs a fresh price and a fresh signature, which only the customer can give. */
  PAYMENT_TOKEN_GAS_UNSUPPORTED: 'INVALID_REQUEST',
  PAYMENT_TOKEN_GAS_UNAVAILABLE: 'RETRY_LATER',
  PAYMENT_TOKEN_GAS_QUOTE_EXPIRED: 'CUSTOMER_ACTION_REQUIRED',
  PAYMENT_TOKEN_GAS_LIMIT_EXCEEDED: 'RETRY_LATER',
  INVALID_GAS_QUOTE: 'INVALID_REQUEST',
  INSUFFICIENT_PAYMENT_TOKEN_FOR_GAS: 'CUSTOMER_ACTION_REQUIRED',
  SPONSORED_TRANSACTION_FAILED: 'RETRY_LATER',
  SPONSORED_PERMIT_FAILED: 'RETRY_LATER',
  /* In flight: the buyer's authorization may already be spent, so the answer is to look the
   * settlement up, never to send another one. */
  SPONSORSHIP_CONFIRMING: 'WAIT',
  INVALID_LINK: 'INVALID_REQUEST',
  LINK_EXPIRED: 'INVALID_REQUEST',
  LINK_UNAVAILABLE: 'INVALID_REQUEST',
  ALREADY_SUBSCRIBED: 'INVALID_REQUEST',
  PAYER_SANCTIONED: 'STOP_SUBSCRIPTION',
  RECIPIENT_SANCTIONED: 'INVALID_REQUEST',
  WEBHOOK_SIGNATURE_INVALID: 'INVALID_REQUEST',
  WEBHOOK_TOO_OLD: 'INVALID_REQUEST',
  // Tron renewals, as the Tron API maps them: an energy price spike waits; only a new signature fixes the rest.
  NETWORK_FEE_HIGH: 'RETRY_LATER',
  TOKEN_FEE_ENABLED: 'RETRY_LATER',
  NETWORK_FEE_ABOVE_SIGNED_MAX: 'CUSTOMER_ACTION_REQUIRED',
  PAYER_PERMISSIONS_CHANGED: 'CUSTOMER_ACTION_REQUIRED',
  PAYER_PERMISSIONS_UNSUPPORTED: 'CUSTOMER_ACTION_REQUIRED',
  REFUND_PAYER_UNSUPPORTED: 'INVALID_REQUEST',
  REFUND_RECORDED_ELSEWHERE: 'INVALID_REQUEST',
  // A configuration error: set tronApiUrl. No retry changes it.
  TRON_NOT_CONFIGURED: 'INVALID_REQUEST',
  // As the APIs map them: wait for the open refund (its terms are in `raw`); a used setup never becomes free again.
  REFUND_IN_PROGRESS: 'WAIT',
  SETUP_ALREADY_USED: 'INVALID_REQUEST',
  // The money moved and waits on the seller's decision: never "pay again", never a failure.
  PAYMENT_FEE_PENDING: 'WAIT',
}

/** Payment links: an invoice paid once, a fixed price paid many times, or a subscription P2Flux collects. */
export type PaymentLinkKind = 'once' | 'reusable' | 'subscription'

export type PaymentLinkTerms = {
  kind: PaymentLinkKind
  recipient: string
  /** Decimal USDC, e.g. "10.00". */
  amount: string
  /** Optional note for the buyer, up to 60 characters, no web or mail addresses. */
  label?: string
  /** Unix seconds. Default 7 days for an invoice, a year otherwise. */
  expiresAt?: number
  /** One-time kinds: `payment_token` - the buyer pays the network fee in USDC (no ETH needed); `auto` - ETH when the wallet has some, else USDC (needs an API with auto links); omit for `native`. Fixed for the link's life. */
  gasPaymentMode?: LinkGasPaymentMode
  /** Subscriptions: seconds between charges, at least one day; the amount at least 1 USDC. */
  period?: number
  /** Subscriptions: number of charges; omit for until cancelled. */
  periods?: number
  /** Subscriptions: days without a payment after which a subscriber is paused (1..90, default 7). */
  suspendAfterDays?: number
  /**
   * Optional webhook for every payment through the link: `payment.paid` (one-time kinds) or
   * `subscription.charged` / `subscription.updated`. Answer it with `handleNotification`.
   */
  notifyUrl?: string
  /** Optional: where the hosted checkout sends the buyer after paying, as for a payment (subscriptions: `p2flux_subscription` instead of `p2flux_reference`). */
  returnUrl?: string
  /** `once` and `reusable` links (not subscriptions), Base only: also offer "Pay privately with Hinkal" (see `PaymentTerms.privatePayment`). */
  privatePayment?: 'hinkal'
  /** Your own order/invoice number (`MERCHANT_REF`: ASCII letters, digits and `. _ : / # -`, 1-64; signed, not encrypted - the buyer can read it, so never personal data). Needs an API with merchant_ref. */
  merchantRef?: string
  /** `once` and `reusable` links: as `PaymentTerms.confirmation`. Not for subscriptions (renewals always wait for the safe block). */
  confirmation?: ConfirmationLevel
  /**
   * As `PaymentTerms.tronRecipient`: a Base link that also takes USDT on Tron. A `T...` `recipient` makes a Tron-only link.
   * On a `subscription` link it changes nothing unless `dual` (or `single`) is set too.
   */
  tronRecipient?: string
  /**
   * P2F-DUAL-SUB-001 (where the API has dual subscriptions on): a `subscription` link with `tronRecipient` on which the
   * buyer's wallet picks USDC on Base or USDT on Tron, renewals staying there; this link's `manage` token lists, stops and
   * collects its Tron subscribers too (`network: 'tron'` in `raw`). Opt-in: without it a subscription link's
   * `tronRecipient` is signed in and unused, as before. "Collect now" for a Tron subscriber answers the Tron API's collect
   * answer and refuses `merchantRef`; the link status is refused (RPC_ERROR, reason TRON_SIDE_UNAVAILABLE) while the Tron
   * side cannot be read.
   */
  dual?: boolean
  /** As `PaymentTerms.notifyDuplicates`, for every payment through the link (with `notifyUrl` and a second wallet). */
  notifyDuplicates?: boolean
  /**
   * A dual subscription link (`tronRecipient`; implies `dual`) for ONE subscriber in total - a billing panel's own service:
   * the network is locked right before the buyer signs, the first wallet whose signature is accepted takes the link for
   * good; any other wallet or network is then refused.
   */
  single?: boolean
}

/** A link's terms, as the API states them. */
export type PaymentLinkTermsView = {
  kind: PaymentLinkKind
  id: string
  chainId: number
  recipient: string
  amount: string
  amountUnits: string
  label?: string
  returnUrl?: string
  createdAt: number
  expiresAt: number
  /** One-time kinds. */
  gasPaymentMode?: LinkGasPaymentMode
  /** One-time kinds: the confirmation level the link was created with (APIs with confirmation levels). */
  confirmation?: ConfirmationLevel
  /** `once` / `reusable` links that offer "Pay privately with Hinkal". */
  privatePayment?: 'hinkal'
  /** Subscriptions. */
  period?: number
  periods?: number
  suspendAfterDays?: number
  /** Present when created with `merchantRef`. */
  merchantRef?: string
  /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
  merchantRefVerified?: boolean
  network?: Network
  tronRecipient?: string
}

export type PaymentLink = PaymentLinkTermsView & {
  /** The public link token. Send `checkoutLink('link', link)` to buyers. */
  link: string
  /** The private manage token. Your overview: `checkoutLink('links', manage)`. Keep it private. */
  manage: string
  /** Present when the link was created with `notifyUrl`. */
  notifyUrl?: string
  /** P2Flux's hosted payment page for this link. Absent from older APIs; self-hosted: `checkoutLink()`. */
  checkoutUrl?: string
  /** Present (true) when `notifyDuplicates` was accepted (with a webhook). */
  notifyDuplicates?: true
  raw: Record<string, unknown>
}

/** What `handleNotification` concluded about one webhook. Fulfil only when `confirmed`. */
export type NotificationResult = {
  confirmed: boolean
  /** The event's own id, as sent. Informational only: anyone can make one up - deduplicate on `dedupeKey`. */
  eventId: string
  /**
   * When confirmed: what to fulfil idempotently on, built from the verified answer - `reference:txHash`
   * for a payment, `subscriptionId:lastPeriod` for a charge. Absent for `subscription.updated`: apply
   * `subscriber.state`.
   */
  dedupeKey?: string
  type: 'payment.paid' | 'payment.duplicate' | 'subscription.charged' | 'subscription.updated' | 'subscription.held' | string
  /** Why it is not confirmed: a verify code (e.g. TERMS_MISMATCH), NOT_YOUR_ORDER, NOT_FOUND, NOT_CURRENT, NOT_CHARGED, NEEDS_LINK_STATUS, DUPLICATE_PAYMENT, MALFORMED, UNKNOWN_EVENT. */
  reason?: string
  /** payment.paid: the API's own verdict. */
  payment?: PaymentVerification
  /** payment.paid confirmed, created with `merchantRef`: from the verdict (never from the event body). */
  merchantRef?: string
  /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
  merchantRefVerified?: boolean
  referenceSalt?: string
  /** subscription.*: the subscriber as the manage view shows it now. */
  subscriber?: PaymentLinkSubscriber
  /** payment.paid of a link paid on its other network (no intent in the event): the payment as the link's manage view shows it. */
  linkPayment?: PaymentLinkPayment
  /** subscription.held (Tron): why this period's renewal waits, e.g. NETWORK_FEE_HIGH. Informational: keep billing. */
  heldReason?: string
  /** NEEDS_LINK_STATUS, DUPLICATE_PAYMENT of a link: what to do instead. */
  detail?: string
  /**
   * `payment.duplicate` (reason DUPLICATE_PAYMENT, never confirmed): the duplicate as the API's recover answer lists
   * it. Record it once (on `refundReference`) as "duplicate payment - refund due", apart from sales; never fulfil.
   */
  duplicate?: PaymentDuplicate
}

/** One webhook event's delivery record (`webhookDeliveries`). */
export type WebhookDelivery = {
  id: string
  type: string
  createdAt: number
  /** `status` 0 means no HTTP answer (timeout, refused connection). */
  attempts: { at: number; status: number; durationMs: number }[]
  /** Unix seconds of the next try; null when finished. */
  nextAt: number | null
  outcome: string
}

export type WebhookDeliveries = { events: WebhookDelivery[]; raw: Record<string, unknown> }

export type PaymentLinkPayment = {
  txHash: string
  /** "0" (or empty) when the payment has no Base block, e.g. a Tron payment: order by `timestamp`, never by this. */
  blockNumber: string
  reference: string
  amountUnits: string
  payer?: string
  timestamp?: number
  /** Manage view: `false` when paid through a privacy service (not refundable to `payer`). */
  refundable?: false
  /** Manage view: `sanctioned`, or `unknown` for a privacy-service payment (not screened). */
  screening?: 'sanctioned' | 'unknown'
  /** Set when the API names it: a dual link lists the payments of both networks. Tron ids without 0x. */
  network?: Network
  txId?: string
  /** A payment on the link's other network: listed only once final there (`true`). Never counted before. */
  final?: true
}

export type PaymentLinkSubscriber = {
  subscriptionId: string
  payer: string
  state: 'active' | 'stopped' | 'suspended' | 'ended'
  startedAt: number
  /** The last period collected (counting from 0). */
  lastPeriod: number
  /** Periods collected so far (0.10+ API; absent from older ones). */
  paidCount?: number
  lastTx?: string
  nextAttemptAt?: number
  lastCode?: string
  /** A dual subscription link's subscriber: the network it subscribed on (P2F-DUAL-SUB-001). Absent on other links. */
  network?: Network
}

export type PaymentLinkStatus = PaymentLinkTermsView & {
  state: 'open' | 'expired'
  /** Manage view only: the public link, to share again. */
  link?: string
  /** Invoices: why a payment found on chain is not counted yet (e.g. PAYMENT_CONFIRMING). */
  code?: string
  /** Reusable links: no later payment is possible. */
  final?: boolean
  /** Reusable links: more than 5,000 payments; the list stops there. */
  truncated?: boolean
  /** Invoices: paid or not. */
  paid?: boolean
  payment?: PaymentLinkPayment
  /** Reusable links, with the manage token: payments read from the chain so far. */
  payments?: PaymentLinkPayment[]
  /** Manage view of an invoice paid more than once: the payments to refund (never a sale). */
  duplicates?: PaymentLinkDuplicate[]
  /** Everything up to the chain's safe block has been read; ask again for more when false. */
  complete?: boolean
  subscribers?: PaymentLinkSubscriber[]
  raw: Record<string, unknown>
}

const linkTerms = (b: Record<string, unknown>): PaymentLinkTermsView => ({
  kind: b.kind as PaymentLinkKind,
  id: b.id as string,
  chainId: b.chain_id as number,
  recipient: b.recipient as string,
  amount: b.amount as string,
  amountUnits: b.amount_units as string,
  ...(b.label ? { label: b.label as string } : {}),
  ...(b.return_url ? { returnUrl: b.return_url as string } : {}),
  createdAt: b.created_at as number,
  expiresAt: b.expires_at as number,
  ...(b.gas_payment_mode ? { gasPaymentMode: b.gas_payment_mode as LinkGasPaymentMode } : {}),
  ...(b.confirmation ? { confirmation: b.confirmation as ConfirmationLevel } : {}),
  ...(b.private_payment === 'hinkal' ? { privatePayment: 'hinkal' as const } : {}),
  ...(b.period ? { period: b.period as number } : {}),
  ...(b.periods ? { periods: b.periods as number } : {}),
  ...(b.suspend_after_days ? { suspendAfterDays: b.suspend_after_days as number } : {}),
  ...refEcho(b),
  network: networkOf(b, TRON_CHAINS.has(b.chain_id as number)),
  ...(typeof b.tron_recipient === 'string' ? { tronRecipient: b.tron_recipient } : {}),
})

/* A Tron payment names `tx_id`, `paid_units` and `paid_at` where a Base one has `tx_hash`, `amount_units` and `timestamp`. */
const linkPayment = (p: Record<string, unknown>): PaymentLinkPayment => ({
  txHash: (p.tx_hash ?? (typeof p.tx_id === 'string' ? `0x${p.tx_id}` : undefined)) as string,
  blockNumber: p.block_number as string,
  reference: p.reference as string,
  amountUnits: (p.amount_units ?? p.paid_units) as string,
  ...(p.payer ? { payer: p.payer as string } : {}),
  ...(p.timestamp ?? p.paid_at ? { timestamp: (p.timestamp ?? p.paid_at) as number } : {}),
  ...(p.network === 'tron' || p.network === 'base' ? { network: p.network } : {}),
  // A dual link lists its Base payments with `tx_id` = the 0x hash: keep it (only a Tron id is bare).
  // A Base link's Tron payment names only the 0x `tx_hash` (live Nile run 16 Dec 2026): its Tron id without 0x.
  ...(typeof p.tx_id === 'string' ? { txId: p.network === 'base' ? p.tx_id : bareTx(p.tx_id) } : p.network === 'tron' && typeof p.tx_hash === 'string' ? { txId: bareTx(p.tx_hash) } : {}),
  ...(p.refundable === false ? { refundable: false as const } : {}),
  ...(p.screening === 'sanctioned' || p.screening === 'unknown' ? { screening: p.screening as 'sanctioned' | 'unknown' } : {}),
  ...(p.final === true ? { final: true as const } : {}),
})

export type P2FluxOptions = {
  apiUrl: string
  /**
   * Milliseconds before a request is abandoned as NETWORK_ERROR. Default 60 s: a charge waits for
   * on-chain confirmation, which on a busy public RPC can take tens of seconds. Abandoning it early
   * is safe but noisy - the payment may still land, and the next call returns ALREADY_CHARGED.
   */
  timeoutMs?: number
  /** Injectable for tests; defaults to global fetch. */
  fetch?: typeof fetch
  /**
   * Where buyers open the checkout, for `checkoutLink()`. Defaults to P2Flux's hosted checkout for
   * the API you use (`api.p2flux.com` -> `https://pay.p2flux.com`, `api-test.p2flux.com` ->
   * `https://pay-test.p2flux.com`). Set it to your own address when you host the checkout yourself,
   * for example `https://pay.yourcompany.com` or `https://yourcompany.com/pay`.
   */
  checkoutUrl?: string
  /**
   * A token from `createMerchantToken()`, sent as the `p2flux-merchant-token` header. Requests paying
   * the token's wallet are then rate limited per wallet (higher) instead of per IP. Capacity only.
   */
  merchantToken?: string
  /** For confirmed partners: `<kid>.<secret>`, sent as the `p2flux-partner-key` header. */
  partnerKey?: string
  /**
   * The Tron API, for Tron tokens (`p2t...`), Tron links and `T...` addresses. Default `<apiUrl>/tron` for
   * `https://api.p2flux.com` and `https://api-test.p2flux.com`; any other apiUrl needs it set, or Tron calls
   * fail with TRON_NOT_CONFIGURED. Base calls never use it.
   */
  tronApiUrl?: string
}

/** The pages of the checkout a link can open. */
/** `link` opens a payment link for a buyer; `links` is the merchant's private overview of one. */
export type CheckoutPage = 'pay' | 'subscribe' | 'cancel' | 'refund' | 'approve' | 'link' | 'links'

const HOSTED_CHECKOUT: Record<string, string> = {
  'api.p2flux.com': 'https://pay.p2flux.com',
  'api-test.p2flux.com': 'https://pay-test.p2flux.com',
}

const CHECKOUT_PAGES = new Set<string>(['pay', 'subscribe', 'cancel', 'refund', 'approve', 'link', 'links'])

/**
 * The checkout's base address: the one given, else the hosted one for a known API, else null.
 *
 * Only ever called from checkoutLink(), never at construction: an optional setting with a typo must
 * not stop a merchant's client from creating, verifying or charging payments. It fails the one call
 * that needs it, with the reason.
 */
const checkoutBase = (apiUrl: string, checkoutUrl: string | undefined): string | null => {
  if (checkoutUrl === undefined || checkoutUrl.trim() === '') {
    let host = ''
    try {
      host = new URL(apiUrl).host.toLowerCase()
    } catch {
      /* not a URL: no hosted default */
    }
    return Object.hasOwn(HOSTED_CHECKOUT, host) ? HOSTED_CHECKOUT[host]! : null
  }
  let url: URL
  try {
    url = new URL(checkoutUrl.trim())
  } catch {
    throw new TypeError(`checkoutUrl is not a URL: ${checkoutUrl}`)
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
    throw new TypeError('checkoutUrl must be https (http only for localhost)')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError('checkoutUrl must not carry credentials, a query or a fragment')
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

/**
 * The two messages a customer with no native currency signs to set their allowance, and the price
 * of the transaction that carries them. Both are complete EIP-712 payloads - pass them to the
 * wallet as they are, and add the standard's own `EIP712Domain` type.
 */
export type SubscriptionSponsorship = {
  quote: NetworkFeeQuote
  allowancePermit: Record<string, unknown>
  networkFeeAuthorization: Record<string, unknown>
}

/**
 * The accounting block, in the SDK's camelCase.
 *
 * Declared as a type since 0.7.0 and, until this was caught, never actually produced - so the
 * figures the fee correction is about reached callers only through `raw`. Mapped here, and asserted
 * field by field in the core's wire-parity suite.
 */
const paymentAccounting = (raw: Record<string, unknown>): PaymentAccounting => ({
  paymentUnits: raw.payment_units as string,
  paymentFeeUnits: raw.payment_fee_units as string,
  networkFeeUnits: raw.network_fee_units as string,
  fixedNetworkFeeUnits: raw.fixed_network_fee_units as string,
  merchantNetUnits: raw.merchant_net_units as string,
  buyerTotalUnits: raw.buyer_total_units as string,
  ...(raw.payer === undefined ? {} : { payer: raw.payer as string }),
  ...(raw.refundable === false ? { refundable: false as const } : {}),
})

/** The wire shape of a quote, in the SDK's camelCase. */
const networkFeeQuote = (raw: Record<string, unknown>): NetworkFeeQuote => ({
  quotedNetworkFeeUnits: raw.quoted_network_fee_units as string,
  maxNetworkFeeUnits: raw.max_network_fee_units as string,
  fixedNetworkFeeUnits: raw.fixed_network_fee_units as string,
  buyerTotalUnits: raw.buyer_total_units as string | undefined,
  quotedAt: raw.quoted_at as number,
  expiresAt: raw.expires_at as number,
  quote: raw.quote as string,
  raw,
})

/** The JSON inside a P2Flux token (`<prefix>.<kid>.<payload>.<mac>`), read without checking its signature (the API checks that). */
function tokenPayload(token: string): Record<string, unknown> {
  try {
    const part = token.split('.')[2] ?? ''
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/')
    const json = typeof atob === 'function' ? atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)) : ''
    const payload = JSON.parse(json) as unknown
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** The reference inside a P2Flux intent token, read without checking its signature (the API checks that). */
function intentReference(intent: string): string {
  const reference = tokenPayload(intent).reference
  return typeof reference === 'string' ? reference : ''
}

/** A Tron address as the Tron API takes it: base58, starting with T. */
const TRON_ADDRESS = /^T[1-9A-HJ-NP-Za-km-z]{33}$/
/** Tron mainnet and Nile. A payment link carries its chain id; every other one is Base. */
const TRON_CHAINS = new Set([728126428, 3448148188])
/** The P2Flux APIs whose Tron API is at `<apiUrl>/tron`. */
const TRON_DEFAULT = new Set(['https://api.p2flux.com', 'https://api-test.p2flux.com'])

/**
 * Does this token belong to the Tron API? Its own tokens all start `p2t` (p2t1/p2t2 intents, p2tsetup1,
 * p2ts1, p2trefund1); a payment link (`p2l1`/`p2lm1`, one format on both) by the chain id inside it.
 */
const tronToken = (token: unknown): boolean =>
  typeof token === 'string' &&
  (token.startsWith('p2t') || ((token.startsWith('p2l1.') || token.startsWith('p2lm1.')) && TRON_CHAINS.has(tokenPayload(token).c as number)))

/** by-setup / redeliver: the Tron API also takes the merchant's Base setup token of a dual setup (it answers for its Tron side). */
const tronSetupOrDual = (token: unknown): boolean => tronToken(token) || (typeof token === 'string' && token.startsWith('p2setup2.'))

/** Tron transaction ids travel without 0x (the Tron API refuses it); the Base-shaped `txHash` carries it. */
const bareTx = (id: string) => id.replace(/^0x/i, '')

/** The network an answer is about: the API's own word when it gives one, else the API that answered. */
const networkOf = (body: Record<string, unknown>, tron: boolean): Network =>
  body.network === 'tron' || body.network === 'base' ? body.network : tron ? 'tron' : 'base'

/** `txId` from an answer: Tron's `tx_id`, else Base's `tx_hash` (without 0x when it names a Tron transaction). */
const txIdOf = (body: Record<string, unknown>, network: Network, hashKey = 'tx_hash', idKey = 'tx_id') => {
  const id = body[idKey] ?? body[hashKey]
  return typeof id === 'string' ? { txId: network === 'tron' ? bareTx(id) : id } : {}
}

/** `refunded_units` / `refund_state` of a duplicate (0.17+ API); nothing when absent or unknown. */
const refundStateOf = (d: Record<string, unknown>) => ({
  ...(typeof d.refunded_units === 'string' ? { refundedUnits: d.refunded_units } : {}),
  ...(d.refund_state === 'not_refunded' || d.refund_state === 'partially_refunded' || d.refund_state === 'refunded' ? { refundState: d.refund_state as DuplicateRefundState } : {}),
})

/** `refund_reference`, `duplicates`, `duplicates_incomplete` of a dual order's verify/recover answer; nothing when absent. */
const orderPayments = (b: Record<string, unknown>): OrderPayments => ({
  ...(typeof b.refund_reference === 'string' ? { refundReference: b.refund_reference } : {}),
  ...(Array.isArray(b.duplicates)
    ? {
        duplicates: (b.duplicates as Record<string, unknown>[]).map((d) => ({
          network: d.network === 'tron' ? ('tron' as const) : ('base' as const),
          txId: d.tx_id as string,
          amount: d.amount as string,
          amountUnits: d.amount_units as string,
          at: d.at as number,
          ...(typeof d.refund_reference === 'string' ? { refundReference: d.refund_reference } : {}),
          ...(d.coin_change === true ? { coinChange: true as const } : {}),
          ...refundStateOf(d),
        })),
      }
    : {}),
  ...(b.duplicates_incomplete === true ? { duplicatesIncomplete: true as const } : {}),
})

/** A Tron not-found answer's window (`window`, `start_by`, `expires_at`, `watch_until`, `received_units`); nothing when absent. */
const paymentWindow = (b: Record<string, unknown>): PaymentWindow => ({
  ...(b.window === 'not_started' || b.window === 'open' || b.window === 'closed' ? { window: b.window } : {}),
  ...(typeof b.start_by === 'number' ? { startBy: b.start_by } : {}),
  ...(typeof b.expires_at === 'number' ? { expiresAt: b.expires_at } : {}),
  ...(typeof b.watch_until === 'number' ? { watchUntil: b.watch_until } : {}),
  ...(typeof b.received_units === 'string' ? { receivedUnits: b.received_units } : {}),
})

/** Same transaction? Base `0x` hashes and Tron ids compared without 0x, case-insensitively. */
const sameTx = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && /^[0-9a-f]{64}$/.test(bareTx(a).toLowerCase()) && bareTx(a).toLowerCase() === bareTx(b).toLowerCase()

/**
 * One webhook event, the same shape from both APIs: the event's data plus `type`, `network` (default base)
 * and `txId` (Tron `tx_id`, Base `tx_hash`). Pure - it checks nothing: run `verifyWebhook` first.
 */
export function normalizeWebhookEvent(event: Record<string, unknown>): Record<string, unknown> & { type: string; network: Network; txId?: string; eventId?: string; createdAt?: number } {
  const data = (event?.data && typeof event.data === 'object' ? event.data : {}) as Record<string, unknown>
  const network = networkOf(data, false)
  return {
    ...data,
    type: typeof event?.type === 'string' ? event.type : '',
    network,
    ...txIdOf(data, network),
    // The event's own id and time, named apart from the data's keys: deduplicate deliveries on eventId.
    ...(typeof event?.id === 'string' ? { eventId: event.id } : {}),
    ...(typeof event?.created_at === 'number' ? { createdAt: event.created_at } : {}),
  }
}

/**
 * The exact text a Tron receiving wallet signs (TronLink `signMessageV2`) for `createMerchantToken()` with a
 * `T...` wallet: `merchantTokenMessage`'s, with the base58 address as is (it is case-sensitive) and the Tron
 * chain id (`capabilities({ network: 'tron' }).chainId`). `apiUrl` is the Tron API's address.
 */
export function tronMerchantTokenMessage(chainId: number, wallet: string, issuedAt: number, apiUrl: string): string {
  return [
    'P2Flux merchant token',
    '',
    'This signature only raises your P2Flux API limits. It moves no funds and approves nothing.',
    '',
    `Wallet: ${wallet}`,
    `API: ${new URL(apiUrl).origin}`,
    `Chain ID: ${chainId}`,
    `Issued at: ${issuedAt}`,
  ].join('\n')
}

/** `merchant_ref` / `merchant_ref_verified` from an answer, in camelCase; nothing when absent. */
const refEcho = (b: Record<string, unknown>) => ({
  ...(typeof b.merchant_ref === 'string' && b.merchant_ref ? { merchantRef: b.merchant_ref } : {}),
  ...(typeof b.merchant_ref_verified === 'boolean' ? { merchantRefVerified: b.merchant_ref_verified } : {}),
})

/** `merchant_ref` / `merchant_ref_verified` / `reference_salt` from an answer, in camelCase; nothing when absent. */
const merchantRefOf = (b: Record<string, unknown>) => ({
  ...refEcho(b),
  ...(typeof b.reference_salt === 'string' ? { referenceSalt: b.reference_salt } : {}),
})

/** The rule the API applies to a merchant_ref. */
export const MERCHANT_REF = /^[A-Za-z0-9._:\/#-]{1,64}$/

/**
 * The exact text a receiving wallet signs with `personal_sign` for `createMerchantToken()`. `chainId` is
 * the API's network (`capabilities().chainId`); `issuedAt` unix seconds, at most 5 minutes old when sent;
 * `apiUrl` the API you send it to (the same `apiUrl` as `createP2Flux`) - its origin is in the text, so
 * the signature is good at that deployment only.
 */
export function merchantTokenMessage(chainId: number, wallet: string, issuedAt: number, apiUrl: string): string {
  return [
    'P2Flux merchant token',
    '',
    'This signature only raises your P2Flux API limits. It moves no funds and approves nothing.',
    '',
    `Wallet: ${wallet.toLowerCase()}`,
    `API: ${new URL(apiUrl).origin}`,
    `Chain ID: ${chainId}`,
    `Issued at: ${issuedAt}`,
  ].join('\n')
}

/**
 * The exact text a receiving wallet signs (`personal_sign`) for `setExchangeSeller()`: turns "Pay from an
 * exchange" on or off. `issuedAt` unix seconds, at most 5 minutes old and newer than the last one accepted.
 */
export function exchangeOptInMessage(chainId: number, wallet: string, action: ExchangeOptInAction, issuedAt: number, apiUrl: string): string {
  return [
    `P2Flux: ${action} exchange payments`,
    '',
    action === 'enable'
      ? 'Buyers may pay this wallet by withdrawing USDC from an exchange. It moves no funds and approves nothing.'
      : 'Buyers may no longer pay this wallet from an exchange. It moves no funds and approves nothing.',
    '',
    `Wallet: ${wallet.toLowerCase()}`,
    `API: ${new URL(apiUrl).origin}`,
    `Chain ID: ${chainId}`,
    `Issued at: ${issuedAt}`,
  ].join('\n')
}

const exchangePayment = (body: Record<string, unknown>): ExchangePayment => {
  const opt = <T>(k: string, name: string) => (body[k] === undefined ? {} : { [name]: body[k] as T })
  return {
    reference: body.reference as string,
    status: (body.status ?? 'none') as ExchangePaymentStatus,
    ...opt<number>('chain_id', 'chainId'),
    ...opt<string>('token', 'token'),
    ...opt<string>('recipient', 'recipient'),
    ...opt<string>('amount', 'amount'),
    ...opt<string>('amount_units', 'amountUnits'),
    ...opt<string>('price_units', 'priceUnits'),
    ...opt<number>('tolerance_bps', 'toleranceBps'),
    ...opt<number>('expires_at', 'expiresAt'),
    ...opt<string>('received_units', 'receivedUnits'),
    ...opt<string>('missing_units', 'missingUnits'),
    ...opt<string>('extra_units', 'extraUnits'),
    ...opt<number>('watch_until', 'watchUntil'),
    confirmationsRequired: (body.confirmations_required ?? null) as number | null,
    txHashes: (body.tx_hashes ?? []) as string[],
    possible: ((body.possible ?? []) as Record<string, unknown>[]).map((p) => ({
      amount: p.amount as string, amountUnits: p.amount_units as string, at: p.at as number,
    })),
    raw: body,
  }
}
/** A Tron push order in the exchange shape: Tron lists `tx_ids` (no 0x) where Base lists `tx_hashes`. */
const tronExchange = (body: Record<string, unknown>): Record<string, unknown> => ({
  ...body,
  tx_hashes: Array.isArray(body.tx_ids) ? body.tx_ids : [],
})
const exchangeEcho = (body: Record<string, unknown>) => ({
  ...(body.exchange === true ? { exchange: true } : {}),
  ...(typeof body.exchange_tolerance_bps === 'number' ? { exchangeToleranceBps: body.exchange_tolerance_bps } : {}),
})

/* Contracts v2: present only on v2 answers, so a v1 answer reads exactly as before. */
const v2Echo = (body: Record<string, unknown>) => (body.contract_version === 2 ? { contractVersion: 2 as const } : {})
const pendingFeeChange = (p: Record<string, unknown>): PendingFeeChange => ({
  feeBps: p.fee_bps as number,
  fixedNetworkFeeUnits: p.fixed_network_fee_units as string,
  partnerRate: p.partner_rate as boolean,
  effectiveAt: p.effective_at as number,
})
const pendingOf = (b: Record<string, unknown>) => ({
  ...(b.pending_change && typeof b.pending_change === 'object' ? { pendingChange: pendingFeeChange(b.pending_change as Record<string, unknown>) } : {}),
  ...(Array.isArray(b.pending_changes) ? { pendingChanges: (b.pending_changes as Record<string, unknown>[]).map(pendingFeeChange) } : {}),
})
const paymentFees = (f: Record<string, unknown>): PaymentFees => ({
  paymentFeeUnits: f.payment_fee_units as string,
  // Tron names it fixed_fee_units.
  fixedNetworkFeeUnits: (f.fixed_network_fee_units ?? f.fixed_fee_units) as string,
  merchantNetUnits: f.merchant_net_units as string,
  ...(typeof f.fee_bps === 'number' ? { feeBps: f.fee_bps } : {}),
  ...(typeof f.partner_rate === 'boolean' ? { partnerRate: f.partner_rate } : {}),
  ...pendingOf(f),
})

const hexBytes = (hex: string) => Uint8Array.from(hex.slice(2).match(/../g) ?? [], (h) => parseInt(h, 16))

/**
 * Does this on-chain `reference` commit to your `merchantRef`? True exactly when
 * `reference == keccak256("p2flux.merchant_ref.v1" || salt || merchantRef)`, computed here with no
 * call to P2Flux - so you, or an auditor you hand the salt to, can prove the payment on chain was
 * CREATED WITH that merchantRef. Not who created it: anyone can create a payment to any wallet with any
 * merchantRef. Ownership comes from your own records (the intent or reference you stored for the order)
 * or `merchantRefVerified` (the creator proved control of the receiving wallet). `salt` is the
 * `referenceSalt` the payment came back with. Malformed input is false.
 */
export function checkMerchantRef(reference: string, salt: string, merchantRef: string): boolean {
  if (!/^0x[0-9a-fA-F]{64}$/.test(reference) || !/^0x[0-9a-fA-F]{64}$/.test(salt) || !MERCHANT_REF.test(merchantRef)) return false
  const domain = new TextEncoder().encode('p2flux.merchant_ref.v1')
  const ref = new TextEncoder().encode(merchantRef)
  const bytes = new Uint8Array(domain.length + 32 + ref.length)
  bytes.set(domain)
  bytes.set(hexBytes(salt), domain.length)
  bytes.set(ref, domain.length + 32)
  return keccak256(bytes) === reference.toLowerCase()
}

const fromBase64Url = (s: string) => {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new TypeError('not base64url')
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0))
}

/* WebCrypto: global in browsers and Node 19+; Node 18 has it only as node:crypto's `webcrypto`. The
 * specifier is a variable so a browser bundle never tries to resolve node:crypto. */
const subtleCrypto = async (): Promise<SubtleCrypto> => {
  if (globalThis.crypto?.subtle) return globalThis.crypto.subtle
  const specifier = 'node:crypto'
  return ((await import(/* @vite-ignore */ specifier)) as { webcrypto: Crypto }).webcrypto.subtle
}

/**
 * The `p2flux-signature` header (`t=<unix>,kid=<id>,v1=<base64url Ed25519>`) checked over the bytes
 * `${t}.${body}`. Resolves to WEBHOOK_TOO_OLD, WEBHOOK_SIGNATURE_INVALID, or null when it verifies.
 * `keyFor` may be asked twice for a kid it does not know (key rotation).
 */
const checkSignature = async (
  body: Uint8Array,
  header: string,
  keyFor: (kid: string, retry: boolean) => Promise<string | undefined>,
  toleranceSec: number,
  now: number,
): Promise<'WEBHOOK_SIGNATURE_INVALID' | 'WEBHOOK_TOO_OLD' | null> => {
  const parts: Record<string, string> = {}
  for (const part of String(header).split(',')) {
    const i = part.indexOf('=')
    if (i > 0) parts[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  const { t, kid, v1 } = parts
  if (!t || !/^\d{1,12}$/.test(t) || !kid || !v1) return 'WEBHOOK_SIGNATURE_INVALID'
  const key = (await keyFor(kid, false)) ?? (await keyFor(kid, true))
  if (!key) return 'WEBHOOK_SIGNATURE_INVALID'
  try {
    const subtle = await subtleCrypto()
    const publicKey = await subtle.importKey('raw', fromBase64Url(key), { name: 'Ed25519' }, false, ['verify'])
    const prefix = new TextEncoder().encode(`${t}.`)
    const signedBytes = new Uint8Array(prefix.length + body.length)
    signedBytes.set(prefix)
    signedBytes.set(body, prefix.length)
    if (!(await subtle.verify({ name: 'Ed25519' }, publicKey, fromBase64Url(v1), signedBytes))) return 'WEBHOOK_SIGNATURE_INVALID'
  } catch {
    return 'WEBHOOK_SIGNATURE_INVALID'
  }
  // Checked after the signature, so a stale answer is only ever given about a genuine P2Flux event.
  return Math.abs(now - Number(t)) > toleranceSec ? 'WEBHOOK_TOO_OLD' : null
}

/**
 * Options the Tron API does not have, refused here before any request: a clear INVALID_REQUEST naming them
 * (`raw.options`, `raw.detail`) instead of the Tron API's bare 400 for an unknown field.
 */
const baseOnly = (given: Record<string, unknown>): Record<string, unknown> | null => {
  const used = Object.keys(given).filter((k) => given[k] !== undefined)
  return used.length === 0
    ? null
    : { error: 'INVALID_REQUEST', action: 'INVALID_REQUEST', reason: 'BASE_ONLY_OPTION', options: used, detail: `not available on Tron: ${used.join(', ')}` }
}
const refuseOnTron = (given: Record<string, unknown>) => {
  const refused = baseOnly(given)
  if (refused) throw new P2FluxError('INVALID_REQUEST', 'INVALID_REQUEST', refused)
}

/**
 * A Base-only call given a Tron token or address: refused here, never sent to the Base API (which would only say
 * the token is invalid). `raw.reason` TRON_NOT_SUPPORTED_HERE; Tron's own route, where one exists, is reached
 * with `p2flux.tron.post`.
 */
const baseOnlyCall = (method: string, ...values: unknown[]) => {
  if (values.some((v) => tronToken(v) || (typeof v === 'string' && TRON_ADDRESS.test(v)))) {
    throw new P2FluxError('INVALID_REQUEST', 'INVALID_REQUEST', {
      error: 'INVALID_REQUEST',
      action: 'INVALID_REQUEST',
      reason: 'TRON_NOT_SUPPORTED_HERE',
      method,
      detail: `${method} is not available on Tron (use p2flux.tron.post for the Tron API's own routes)`,
    })
  }
}

/**
 * The Tron capabilities answer (one `token`, `operations` as objects) in the Base shape. The Tron answer does not
 * name the USDT contract: `address` is empty (resolvePayment's `token` has it). The buyer pays Tron's network
 * cost itself (TRX or energy; GasFree is an operation, not a gas mode), and nothing is sponsored by contract.
 */
const tronTokens = (body: Record<string, unknown>): Capabilities['tokens'] => {
  const token = (body.token ?? {}) as Record<string, unknown>
  if (typeof token.symbol !== 'string') return []
  const ops = (body.operations ?? {}) as Record<string, Record<string, unknown> | undefined>
  const oneTime = ops.one_time_payment
  return [{
    address: typeof token.address === 'string' ? token.address : '',
    symbol: token.symbol,
    decimals: token.decimals as number,
    gasPaymentModes: ['native'],
    fixedNetworkFeeUnits: typeof oneTime?.fixed_fee_units === 'string' ? oneTime.fixed_fee_units : '0',
    operations: {
      one_time_payment: Boolean(oneTime),
      subscription: Boolean(ops.subscription),
      refund: Boolean(ops.refund),
      coin_change: ops.coin_change?.enabled === true,
      gasfree: oneTime?.gasfree === true,
    },
    sponsorContracts: {},
    zeroNativeRevoke: false,
  }]
}

export function createP2Flux(options: P2FluxOptions) {
  const base = options.apiUrl.replace(/\/$/, '')
  const timeoutMs = options.timeoutMs ?? 60_000
  const fetchImpl = options.fetch ?? globalThis.fetch
  const limitHeaders: Record<string, string> = {
    'content-type': 'application/json',
    ...(options.merchantToken ? { 'p2flux-merchant-token': options.merchantToken } : {}),
    ...(options.partnerKey ? { 'p2flux-partner-key': options.partnerKey } : {}),
  }

  /* The Tron API: its own process with the same /v1 paths, under /tron on P2Flux's hosts. Resolved here and
   * only checked when a Tron call is made, so a Base-only merchant never meets it. */
  const tronBase = (options.tronApiUrl ?? (TRON_DEFAULT.has(base) ? `${base}/tron` : '')).replace(/\/$/, '')

  const send = async (root: string, path: string, body: unknown, method: 'POST' | 'GET' = 'POST'): Promise<{ httpStatus: number; body: Record<string, unknown> }> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetchImpl(`${root}${path}`, {
        method,
        headers: limitHeaders,
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      })
      const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>
      return { httpStatus: res.status, body: parsed }
    } catch {
      // Unreachable API, DNS failure, timeout: never a payment outcome, always retryable. The
      // charge may or may not have landed - retrying is safe either way, which is the point.
      throw new P2FluxError('NETWORK_ERROR', 'RETRY_LATER')
    } finally {
      clearTimeout(timer)
    }
  }

  const post = (path: string, body: unknown) => send(base, path, body)

  /** Throwing variant for non-charge calls, where every failure really is exceptional. */
  const postOrThrow = async (path: string, body: unknown) => {
    const { httpStatus, body: payload } = await post(path, body)
    if (httpStatus >= 400) {
      const status = (payload.error as ChargeStatus) ?? 'INTERNAL_ERROR'
      throw new P2FluxError(status, ACTIONS[status] ?? 'RETRY_LATER', payload)
    }
    return payload
  }

  const tronRequest = async (path: string, body: unknown, method: 'POST' | 'GET' = 'POST') => {
    if (!tronBase) throw new P2FluxError('TRON_NOT_CONFIGURED', 'INVALID_REQUEST')
    return send(tronBase, path, body, method)
  }
  /* As postOrThrow; a code this SDK does not know yet keeps the action the Tron API sent with it. */
  const tronPostOrThrow = async (path: string, body: unknown, method: 'POST' | 'GET' = 'POST') => {
    const { httpStatus, body: payload } = await tronRequest(path, body, method)
    if (httpStatus >= 400) {
      const status = (payload.error as ChargeStatus) ?? 'INTERNAL_ERROR'
      throw new P2FluxError(status, ACTIONS[status] ?? (payload.action as MerchantAction | undefined) ?? 'RETRY_LATER', payload)
    }
    return payload
  }
  /* The Tron recurring contract (base58): the Tron setup answer does not name it, capabilities does. Asked once per
   * client; a failed ask is not kept, and leaves `contract` empty rather than failing the subscription. */
  let tronContract: Promise<string> | undefined
  const tronSubscriptionContract = () => {
    tronContract ??= tronPostOrThrow('/v1/capabilities', undefined, 'GET').then(
      (b) => (((b.operations as Record<string, Record<string, unknown>> | undefined)?.subscription?.contract as string) ?? ''),
      (): string => {
        tronContract = undefined
        return ''
      },
    )
    return tronContract
  }
  /** The API a call goes to: Base, exactly as before, unless the token or address is Tron's. */
  const api = (tron: boolean) => (tron ? { post: tronRequest, postOrThrow: tronPostOrThrow } : { post, postOrThrow })

  /* A charge answer, whether it came from /v1/charges or from "collect now" on a payment link. */
  const chargeAt = async (path: string, payload: Record<string, unknown>, tron = false, refused: Record<string, unknown> | null = null): Promise<ChargeResult> => {
    const body: Record<string, unknown> = refused !== null ? refused : await api(tron)
      .post(path, payload)
      .then((res) => res.body)
      // An unreachable API is not a payment outcome, but a merchant loop should not have to
      // try/catch around it either: it comes back as NETWORK_ERROR / RETRY_LATER like any other
      // retryable result. The charge may or may not have landed; retrying is safe either way.
      .catch((err: unknown) =>
        err instanceof P2FluxError ? ({ error: err.status } as Record<string, unknown>) : Promise.reject(err),
      )
    const status = ((body.status as string) ?? (body.error as string) ?? 'INTERNAL_ERROR') as ChargeStatus
    const action = ((body.action as MerchantAction) ?? ACTIONS[status] ?? 'RETRY_LATER') as MerchantAction
    return {
      status,
      ok: status === 'CHARGED' || status === 'ALREADY_CHARGED',
      alreadyPaid: status === 'ALREADY_CHARGED',
      action,
      // WAIT is retryable in the only sense that matters here: ask the same question again.
      retryable: action === 'RETRY_LATER' || action === 'WAIT',
      txHash: body.tx_hash as string | undefined,
      amount: body.amount as string | undefined,
      subscriptionId: body.subscription_id as string | undefined,
      periodIndex: body.period_index as number | undefined,
      nextPeriodAt: body.next_period_at as string | undefined,
      ...refEcho(body),
      network: networkOf(body, tron),
      ...txIdOf(body, networkOf(body, tron)),
      ...(typeof body.net === 'string' ? { net: body.net } : {}),
      ...(typeof body.fee === 'string' ? { fee: body.fee } : {}),
      ...(typeof body.fixed_fee === 'string' ? { fixedFee: body.fixed_fee } : {}),
      ...(typeof body.gas_reimbursement === 'string' ? { gasReimbursement: body.gas_reimbursement } : {}),
      ...(typeof body.period_start === 'string' ? { periodStart: body.period_start } : {}),
      ...(typeof body.period_end === 'string' ? { periodEnd: body.period_end } : {}),
      ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
      ...(typeof body.duplicate_of === 'string' ? { duplicateOf: body.duplicate_of } : {}),
      raw: body,
    }
  }

  /* The webhook signing keys from capabilities: fetched once, again only for a kid not seen yet
   * (a rotation), and then at most once a minute so forged kids cannot make every check a fetch.
   * A failed refetch keeps the keys already known: the map is swapped only after a good answer. */
  let knownKeys: Record<string, string> | undefined
  let keysAt = 0
  let keysFetch: Promise<void> | undefined
  const fetchKeys = () =>
    (keysFetch ??= client
      .capabilities()
      .then((c) => {
        knownKeys = Object.fromEntries((c.webhookSigningKeys ?? []).map((k) => [k.kid, k.publicKey]))
      })
      .finally(() => (keysFetch = undefined)))
  const signingKey = async (kid: string, retry: boolean): Promise<string | undefined> => {
    if (!knownKeys || retry) {
      if (knownKeys && Date.now() - keysAt <= 60_000) return undefined
      keysAt = Date.now()
      await fetchKeys()
    }
    return Object.hasOwn(knownKeys!, kid) ? knownKeys![kid] : undefined
  }

  const client = {
    /**
     * Check a webhook's `p2flux-signature` header and return the parsed event.
     *
     * Pass the body EXACTLY as received (the raw string or bytes, before any JSON parsing) and the
     * header's value. Throws P2FluxError `WEBHOOK_SIGNATURE_INVALID` (not signed by P2Flux, or
     * changed) or `WEBHOOK_TOO_OLD` (signed more than `toleranceSec` from now - a replay, or a
     * clock to fix); both have action INVALID_REQUEST. Fetching the keys can throw NETWORK_ERROR.
     *
     * A valid signature proves P2Flux sent this event, not that money moved: still decide on
     * money with `verifyPayment` (or `handleNotification`, which does both).
     */
    async verifyWebhook(rawBody: string | Uint8Array, header: string, options: VerifyWebhookOptions = {}): Promise<Record<string, unknown>> {
      const bytes = typeof rawBody === 'string' ? new TextEncoder().encode(rawBody) : rawBody
      const keys = options.keys
      const tolerance = options.toleranceSec ?? 300
      if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0) throw new TypeError('toleranceSec must be a finite number of seconds, 0 or more')
      const failure = await checkSignature(
        bytes,
        header,
        keys ? async (kid) => (Object.hasOwn(keys, kid) ? keys[kid] : undefined) : signingKey,
        tolerance,
        options.now ?? Math.floor(Date.now() / 1000),
      )
      if (failure) throw new P2FluxError(failure, 'INVALID_REQUEST')
      try {
        return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>
      } catch {
        throw new P2FluxError('WEBHOOK_SIGNATURE_INVALID', 'INVALID_REQUEST', { reason: 'MALFORMED' })
      }
    },

    /**
     * The address that opens a checkout page for a token the API issued: `pay` for a payment intent,
     * `subscribe` for a setup token, `cancel`, `refund` and `approve` for theirs. The token goes in
     * the fragment, which browsers never send to a server or put in a Referer header.
     *
     * Uses `checkoutUrl`, or P2Flux's hosted checkout for the API you use; throws when neither is
     * known (an API address of your own needs an explicit `checkoutUrl`).
     */
    checkoutLink(page: CheckoutPage, token: string): string {
      if (!CHECKOUT_PAGES.has(page)) throw new TypeError(`unknown checkout page: ${page}`)
      if (!token) throw new TypeError('checkoutLink needs a token')
      const checkout = checkoutBase(base, options.checkoutUrl)
      if (!checkout) throw new TypeError('checkoutUrl is required for this apiUrl')
      return `${checkout}/#/${page}/${encodeURIComponent(token)}`
    },

    /**
     * Create a signed one-time payment intent.
     *
     * The intent is a capability for exactly this recipient and amount - nothing else can settle
     * against it. Hand it to the buyer as a checkout link fragment (`#/pay/<intent>`); the fragment
     * never reaches a server log or a Referer header. Store the intent with your order: verify,
     * recovery and refunds all start from it.
     */
    async createPayment(terms: PaymentTerms): Promise<PaymentIntent> {
      // A `T...` recipient is a Tron-only merchant: the Tron API (which refuses the Base-only options).
      const tron = TRON_ADDRESS.test(terms.recipient)
      if (tron) {
        const { gasPaymentMode, contractVersion, privatePayment, exchange, exchangeToleranceBps, confirmation, tronRecipient } = terms
        refuseOnTron({ gasPaymentMode, contractVersion, privatePayment, exchange, exchangeToleranceBps, confirmation, tronRecipient })
      }
      const body = await api(tron).postOrThrow('/v1/payments', {
        recipient: terms.recipient,
        amount: terms.amount,
        ...(terms.gasPaymentMode === undefined ? {} : { gas_payment_mode: terms.gasPaymentMode }),
        ...(terms.contractVersion === undefined ? {} : { contract_version: terms.contractVersion }),
        ...(terms.notifyUrl === undefined ? {} : { notify_url: terms.notifyUrl }),
        ...(terms.returnUrl === undefined ? {} : { return_url: terms.returnUrl }),
        ...(terms.privatePayment === undefined ? {} : { private_payment: terms.privatePayment }),
        ...(terms.merchantRef === undefined ? {} : { merchant_ref: terms.merchantRef }),
        ...(terms.exchange === undefined ? {} : { exchange: terms.exchange }),
        ...(terms.exchangeToleranceBps === undefined ? {} : { exchange_tolerance_bps: terms.exchangeToleranceBps }),
        ...(terms.confirmation === undefined ? {} : { confirmation: terms.confirmation }),
        ...(terms.tronRecipient === undefined ? {} : { tron_recipient: terms.tronRecipient }),
        ...(terms.notifyDuplicates === undefined ? {} : { notify_duplicates: terms.notifyDuplicates }),
      })
      const pay = (body.pay ?? {}) as Record<string, unknown>
      return {
        intent: body.intent as string,
        reference: body.reference as string,
        amount: body.amount as string,
        expiresAt: body.expires_at as number,
        pay: {
          chainId: pay.chain_id as number,
          splitter: pay.splitter as string,
          token: pay.token as string,
          recipient: pay.recipient as string,
          amountUnits: pay.amount_units as string,
          // Tron's pay block has no splitter (USDT goes straight to the merchant) and no reference of its own.
          reference: (pay.reference ?? body.reference) as string,
        },
        ...(body.notify_url ? { notifyUrl: body.notify_url as string } : {}),
        ...(body.return_url ? { returnUrl: body.return_url as string } : {}),
        ...(body.private_payment === 'hinkal' ? { privatePayment: 'hinkal' as const } : {}),
        ...(body.checkout_url ? { checkoutUrl: body.checkout_url as string } : {}),
        ...merchantRefOf(body),
        ...exchangeEcho(body),
        ...v2Echo(body),
        ...(body.fees && typeof body.fees === 'object' ? { fees: paymentFees(body.fees as Record<string, unknown>) } : {}),
        network: networkOf(body, tron),
        ...(typeof body.tron_recipient === 'string' ? { tronRecipient: body.tron_recipient } : {}),
        ...(body.notify_duplicates === true ? { notifyDuplicates: true as const } : {}),
        raw: body,
      }
    },

    /**
     * The authoritative terms for a checkout to display, read back from the intent itself.
     * `sponsored: true` (v2 `auto` payments only, buyer without ETH) also prices the sponsored payment.
     */
    async resolvePayment(intent: string, options: { sponsored?: boolean } = {}): Promise<ResolvedPayment> {
      const tron = tronToken(intent)
      if (tron) refuseOnTron({ sponsored: options.sponsored === true ? true : undefined })
      const raw = await api(tron).postOrThrow('/v1/payments/resolve', { intent, ...(options.sponsored === true ? { sponsored: true } : {}) })
      // Tron states the recipient, token, chain and units inside `pay`.
      const body = tron ? { ...((raw.pay ?? {}) as Record<string, unknown>), ...raw } : raw
      return {
        recipient: body.recipient as string,
        amount: body.amount as string,
        amountUnits: body.amount_units as string,
        token: body.token as string,
        splitter: body.splitter as string,
        chainId: body.chain_id as number,
        reference: body.reference as string,
        expiresAt: body.expires_at as number,
        confirmationsRequired: (body.confirmations_required ?? null) as number | null,
        gasPaymentMode: (body.gas_payment_mode ?? 'native') as GasPaymentMode | 'auto',
        ...v2Echo(body),
        ...(body.network_fee_quote === undefined
          ? {}
          : { networkFeeQuote: networkFeeQuote(body.network_fee_quote as Record<string, unknown>) }),
        ...(body.return_url ? { returnUrl: body.return_url as string } : {}),
        ...(body.private_payment === 'hinkal' ? { privatePayment: 'hinkal' as const } : {}),
        ...refEcho(body),
        ...exchangeEcho(body),
        ...(body.exchange_started === true ? { exchangeStarted: true } : {}),
        network: networkOf(raw, tron),
        raw,
      }
    },

    /**
     * The buyer chose to pay from an exchange: the exact amount (price plus unique cents), the seller's
     * address and the window. Asking again returns the same order. Only for a payment made with `exchange`.
     */
    async startExchangePayment(intent: string): Promise<ExchangePayment> {
      // Tron: the push order's exchange path (one transfer from the exchange, fee on the seller's invoice).
      if (tronToken(intent)) return exchangePayment(tronExchange(await tronPostOrThrow('/v1/payments/push/start', { intent })))
      return exchangePayment(await postOrThrow('/v1/payments/exchange', { intent }))
    },

    /**
     * Where an exchange payment stands, from P2Flux's record (no chain read). The way to confirm an
     * exchange webhook (`data.exchange` true): fulfil on `paid` or `overpaid` only.
     */
    async exchangePaymentStatus(intent: string): Promise<ExchangePayment> {
      if (tronToken(intent)) return exchangePayment(tronExchange(await tronPostOrThrow('/v1/payments/push/status', { intent })))
      return exchangePayment(await postOrThrow('/v1/payments/exchange/status', { intent }))
    },

    /**
     * Seller only (`merchantToken` for the receiving wallet; a partner key is refused): count a possible payment
     * (from `payment.possible`), or a late one, for this order. Refused once the order is paid.
     */
    async acceptExchangePayment(args: { intent: string; txHash: string; logIndex: number }): Promise<ExchangePayment> {
      // Tron names a transfer by its transaction alone: `logIndex` is not sent.
      if (tronToken(args.intent)) return exchangePayment(tronExchange(await tronPostOrThrow('/v1/payments/push/accept', { intent: args.intent, tx_id: bareTx(args.txHash) })))
      return exchangePayment(await postOrThrow('/v1/payments/exchange/accept', { intent: args.intent, tx_hash: args.txHash, log_index: args.logIndex }))
    },

    /**
     * Turn "Pay from an exchange" on or off for a receiving wallet: sign `exchangeOptInMessage(...)` with
     * it, or omit `signature` / `issuedAt` when this client carries a `merchantToken` for that wallet.
     */
    async setExchangeSeller(args: { wallet: string; action: ExchangeOptInAction; issuedAt?: number; signature?: string }): Promise<ExchangeSeller> {
      // Tron: only with this client's merchant token for the wallet (no signed opt-in message on Tron).
      if (TRON_ADDRESS.test(args.wallet)) {
        refuseOnTron({ issuedAt: args.issuedAt, signature: args.signature })
        const body = await tronPostOrThrow('/v1/push/exchange', { recipient: args.wallet, enabled: args.action === 'enable' })
        return { wallet: body.wallet as string, exchangeEnabled: body.exchange_enabled === true, raw: body }
      }
      const body = await postOrThrow('/v1/exchange/sellers', {
        wallet: args.wallet,
        action: args.action,
        ...(args.issuedAt === undefined ? {} : { issued_at: args.issuedAt }),
        ...(args.signature === undefined ? {} : { signature: args.signature }),
      })
      return { wallet: body.wallet as string, exchangeEnabled: body.exchange_enabled === true, raw: body }
    },

    /** Whether "Pay from an exchange" is on for a wallet. Public, no chain read. */
    async exchangeSellerStatus(wallet: string): Promise<ExchangeSeller> {
      const body = TRON_ADDRESS.test(wallet)
        ? await tronPostOrThrow('/v1/push/exchange/status', { recipient: wallet })
        : await postOrThrow('/v1/exchange/sellers/status', { wallet })
      return { wallet: body.wallet as string, exchangeEnabled: body.exchange_enabled === true, raw: body }
    },

    /**
     * Settle a payment whose buyer holds no native currency.
     *
     * The buyer signs the token authorization the checkout showed them; this hands that signature to
     * P2Flux, which sends the transaction and takes the quoted network fee out of the same
     * authorization. `CONFIRMING` means it is in flight - ask `verifyPayment` about the hash rather
     * than calling this again, because the buyer's authorization may already be spent.
     */
    async sponsorPayment(args: {
      intent: string
      quote: string
      payer: string
      signature: string
    }): Promise<SponsoredPaymentResult> {
      baseOnlyCall('sponsorPayment', args.intent, args.payer)
      const body = await postOrThrow('/v1/payments/sponsor', {
        intent: args.intent,
        quote: args.quote,
        payer: args.payer,
        signature: args.signature,
      })
      return {
        status: body.status as 'SUBMITTED' | 'CONFIRMING',
        txHash: body.tx_hash as string,
        reference: body.reference as string,
        networkFeeUnits: body.network_fee_units as string,
        fixedNetworkFeeUnits: body.fixed_network_fee_units as string,
        buyerTotalUnits: body.buyer_total_units as string,
        ...(body.native_gas_spent_wei === undefined
          ? {}
          : { nativeGasSpentWei: body.native_gas_spent_wei as string }),
        ...(body.block_number === undefined ? {} : { blockNumber: body.block_number as string }),
        raw: body,
      }
    },

    /**
     * Carry a customer's signed allowance change onto the chain.
     *
     * `allowanceUnits: '0'` removes the allowance, which stops collection - it does NOT revoke the
     * recurring authorization, which only the payer's own transaction can do. Report the two
     * separately to customers.
     */
    async submitAllowanceRestore(args: {
      approveToken: string
      quote: string
      permitSignature: string
      networkFeeSignature: string
      allowanceUnits?: string
      permitNonce?: string
    }): Promise<Record<string, unknown>> {
      baseOnlyCall('submitAllowanceRestore', args.approveToken)
      return postOrThrow('/v1/allowances/restore/submit', {
        approve_token: args.approveToken,
        quote: args.quote,
        permit_signature: args.permitSignature,
        network_fee_signature: args.networkFeeSignature,
        ...(args.allowanceUnits === undefined ? {} : { allowance_units: args.allowanceUnits }),
        ...(args.permitNonce === undefined ? {} : { permit_nonce: args.permitNonce }),
      })
    },

    /**
     * ECB daily euro reference rates for USD and GBP, `from`..`to` (YYYY-MM-DD, at most 366 days), from
     * P2Flux's own copy. For statements in EUR or GBP; USDC counts as USD 1:1.
     */
    async rates(range: { from: string; to: string }): Promise<Rates> {
      const body = await postOrThrow('/v1/rates', { from: range.from, to: range.to })
      const days = (body.rates ?? {}) as Record<string, { USD: number; GBP: number; rate_date: string }>
      return {
        source: 'ECB',
        base: 'EUR',
        fetchedAt: body.fetched_at as number,
        rates: Object.fromEntries(Object.entries(days).map(([day, r]) => [day, { USD: r.USD, GBP: r.GBP, rateDate: r.rate_date }])),
      }
    },

    /**
     * Prove your receiving wallet once for higher limits: sign `merchantTokenMessage(chainId, wallet,
     * issuedAt, apiUrl)` with that wallet (`personal_sign`; a Safe works too), then pass the token back as
     * `createP2Flux({ merchantToken })`. Valid 30 days; it moves no money and opens no data.
     */
    async createMerchantToken(input: { wallet: string; signature: string; issuedAt: number }): Promise<MerchantToken> {
      // A `T...` wallet signs `tronMerchantTokenMessage` (TronLink signMessageV2); its token is good at the Tron API only.
      const body = await api(TRON_ADDRESS.test(input.wallet)).postOrThrow('/v1/merchant-token', { wallet: input.wallet, signature: input.signature, issued_at: input.issuedAt })
      return { merchantToken: body.merchant_token as string, wallet: body.wallet as string, expiresAt: body.expires_at as number, raw: body }
    },

    /**
     * What this deployment supports, before you offer a buyer anything.
     *
     * Read it once at start-up rather than per checkout: it changes only when the deployment does.
     */
    async capabilities(options: { network?: Network } = {}): Promise<Capabilities> {
      const tron = options.network === 'tron'
      // POST, not GET: the endpoint answers both, and POST is the one shape every transport a host
      // might inject can make. The Tron API answers GET only.
      const body = tron ? await tronPostOrThrow('/v1/capabilities', undefined, 'GET') : await postOrThrow('/v1/capabilities', {})
      return {
        chainId: body.chain_id as number,
        network: body.network as string | undefined,
        nativeCurrency: body.native_currency as string | undefined,
        // Tron answers without `supported` (and with `token` and `operations` in its own shape: read `raw`).
        supported: tron ? typeof body.chain_id === 'number' : Boolean(body.supported),
        tokens: tron ? tronTokens(body) : ((body.tokens ?? []) as Record<string, unknown>[]).map((token) => ({
          address: token.address as string,
          symbol: token.symbol as string,
          decimals: token.decimals as number,
          gasPaymentModes: token.gas_payment_modes as GasPaymentMode[],
          fixedNetworkFeeUnits: token.fixed_network_fee_units as string,
          operations: (token.operations ?? {}) as Record<string, boolean>,
          sponsorContracts: (token.sponsor_contracts ?? {}) as Record<string, string | null>,
          zeroNativeRevoke: Boolean(token.zero_native_revoke),
        })),
        ...(Array.isArray(body.webhook_signing_keys)
          ? {
              webhookSigningKeys: (body.webhook_signing_keys as Record<string, unknown>[]).map((k) => ({
                kid: k.kid as string,
                alg: k.alg as 'Ed25519',
                publicKey: k.public_key as string,
              })),
            }
          : {}),
        raw: body,
      }
    },

    /**
     * Verify a payment against the chain. Returns a verdict, not an exception: `valid: false` with
     * `PAYMENT_CONFIRMING` means ask again in a few seconds about the SAME hash; the other codes
     * mean this transaction does not settle this intent. Only a malformed request, rate limiting or
     * an unreachable API throws.
     *
     * Pass back the `settlementReceipt` from an earlier confirmed verdict and the repeat answer
     * costs the API no chain reads. Verify deliberately ignores intent expiry: a settlement that
     * happened is a fact, however late you ask about it.
     */
    /*
     * Tron (a `p2t` intent): with `txHash` '' the API looks for the payment itself (as `recoverPayment` does:
     * Tron's verify is also its recovery); a Tron id is sent without 0x. Not paid yet is `valid: false` PAYMENT_NOT_FOUND with
     * `status` saying where the order stands; `late` and `underpaid` wait for the merchant to accept them.
     */
    async verifyPayment(intent: string, txHash: string, settlementReceipt?: string): Promise<PaymentVerification> {
      const tron = tronToken(intent)
      if (tron) refuseOnTron({ settlementReceipt })
      const body = tron
        ? await tronPostOrThrow('/v1/payments/verify', { intent, ...(txHash ? { tx_id: bareTx(txHash) } : {}) })
        : await postOrThrow('/v1/payments/verify', {
            intent,
            // A Tron-style id (64 hex, no 0x, as normalizeWebhookEvent gives) for a dual order: Base needs the 0x.
            tx_hash: /^[0-9a-fA-F]{64}$/.test(txHash) ? `0x${txHash}` : txHash,
            ...(settlementReceipt === undefined ? {} : { settlement_receipt: settlementReceipt }),
          })
      const network = networkOf(body, tron)
      if (body.valid === true) {
        return {
          valid: true,
          txHash: (body.tx_hash ?? (typeof body.tx_id === 'string' ? `0x${body.tx_id}` : undefined)) as string,
          reference: body.reference as string | undefined,
          amount: body.amount as string | undefined,
          blockNumber: body.block_number as string | undefined,
          blockHash: body.block_hash as string | undefined,
          settlementReceipt: body.settlement_receipt as string | undefined,
          // The Tron API's accounting has its own fields (gross_units, ...): read it from `raw`.
          ...(body.accounting === undefined || tron
            ? {}
            : { accounting: paymentAccounting(body.accounting as Record<string, unknown>) }),
          ...(body.gas_payment_mode === undefined
            ? {}
            : { gasPaymentMode: body.gas_payment_mode as GasPaymentMode }),
          ...(body.screening === undefined ? {} : { screening: body.screening as 'clear' | 'sanctioned' | 'unknown' }),
          ...merchantRefOf(body),
          network,
          ...txIdOf(body, network),
          ...(typeof body.status === 'string' ? { status: body.status } : {}),
          ...(Array.isArray(body.tx_ids) ? { txIds: body.tx_ids as string[] } : {}),
          ...(typeof body.paid === 'string' ? { paid: body.paid } : {}),
          ...(typeof body.payer === 'string' ? { payer: body.payer } : {}),
          ...(typeof body.paid_at === 'number' ? { paidAt: body.paid_at } : {}),
          ...(typeof body.late === 'boolean' ? { late: body.late } : {}),
          ...orderPayments(body),
          raw: body,
        }
      }
      /* Base's shape for a payment that arrived and is settling (about a minute on Tron): PAYMENT_CONFIRMING / WAIT,
       * never "not found" - a cron must not give up on it. Tron's own word ('confirming') stays in `status`. */
      const settling = tron && body.status === 'confirming'
      const code = (settling ? 'PAYMENT_CONFIRMING' : ((body.code as string) ?? 'INTERNAL_ERROR')) as ChargeStatus
      return {
        valid: false,
        code,
        action: ACTIONS[code] ?? (tron ? (body.action as MerchantAction | undefined) : undefined) ?? 'RETRY_LATER',
        ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
        network,
        ...(typeof body.status === 'string' ? { status: body.status } : {}),
        ...(typeof body.refund_reference === 'string' ? { refundReference: body.refund_reference } : {}),
        ...paymentWindow(body),
        raw: body,
      }
    },

    /**
     * Create subscription terms and a signed setup token.
     *
     * `period` is seconds - on-chain periods are seconds, however your plans phrase it. Hand the
     * token to the customer as `#/subscribe/<setup_token>`; their wallet authorizes, and the
     * finalize step turns their signature into the `p2s2.` charge capability your renewal job uses.
     * Keep the returned `salt`: it is how you prove a returned capability came from THIS checkout.
     */
    async createSubscription(terms: SubscriptionTerms): Promise<SubscriptionSetup> {
      // A `T...` recipient: a subscription on Tron, renewed on Tron (no cross-network subscriptions).
      const tron = TRON_ADDRESS.test(terms.recipient)
      if (tron) refuseOnTron({ allowance: terms.allowance, returnUrl: terms.returnUrl, contractVersion: terms.contractVersion, tronRecipient: terms.tronRecipient })
      const body = await api(tron).postOrThrow('/v1/subscriptions', {
        recipient: terms.recipient,
        amount: terms.amount,
        period: terms.period,
        ...(terms.end === undefined ? {} : { end: terms.end }),
        ...(terms.allowance === undefined ? {} : { allowance: terms.allowance }),
        ...(terms.merchantRef === undefined ? {} : { merchant_ref: terms.merchantRef }),
        ...(terms.notifyUrl === undefined ? {} : { notify_url: terms.notifyUrl }),
        ...(terms.returnUrl === undefined ? {} : { return_url: terms.returnUrl }),
        ...(terms.contractVersion === undefined ? {} : { contract_version: terms.contractVersion }),
        ...(terms.tronRecipient === undefined ? {} : { tron_recipient: terms.tronRecipient }),
      })
      /* Tron answers `setup` (not `setup_token`) and states the chain and salt only inside it. The salt is
       * what ties a `subscription.created` event to this setup (`handleSubscriptionCreated`). */
      const setup = (body.setup_token ?? body.setup) as string
      const inside = tron ? tokenPayload(setup) : {}
      return {
        setupToken: setup,
        expiresAt: body.expires_at as number,
        chainId: (body.chain_id ?? inside.chain) as number,
        contract: (body.contract ?? (tron ? await tronSubscriptionContract() : undefined)) as string,
        amount: body.amount as string,
        salt: (body.salt ?? inside.salt) as string,
        ...(typeof body.checkout_valid_until === 'number' ? { checkoutValidUntil: body.checkout_valid_until } : {}),
        ...(typeof body.notify_url === 'string' ? { notifyUrl: body.notify_url } : {}),
        ...(typeof body.return_url === 'string' ? { returnUrl: body.return_url } : {}),
        ...refEcho(body),
        ...v2Echo(body),
        ...(typeof body.fee_bps === 'number' ? { feeBps: body.fee_bps } : {}),
        ...pendingOf(body),
        ...(typeof body.tron_recipient === 'string' ? { tronRecipient: body.tron_recipient } : {}),
        network: networkOf(body, tron),
        raw: body,
      }
    },

    /**
     * Answer a `subscription.created` webhook: the buyer signed the subscription you set up with `notifyUrl`.
     * Pass the RAW body (a string), the `p2flux-signature` header and the `salt` createSubscription returned for the
     * setup you are waiting on.
     *
     * Confirmed means: signed by P2Flux, for exactly that setup (salt), and the API itself reads the same terms out of
     * the reference. `subscription` is then the reference `charge()` needs: store it and collect the first payment,
     * idempotently on `dedupeKey` (the subscription id - the same subscription can be announced twice, the second
     * time with `allowanceReady` true). The salt is what makes it yours: anyone can create a setup naming your wallet,
     * your webhook and one of your order numbers at a lower price, so never act on `merchantRef` alone.
     * `allowanceReady: false` is not "do not charge": try, and retry later on INSUFFICIENT_ALLOWANCE.
     * One subscription per customer and plan is yours to enforce: two checkouts by one buyer are two subscriptions.
     *
     * `confirmed: false`: answer 2xx and do nothing for NOT_YOUR_SETUP, TERMS_MISMATCH, UNKNOWN_EVENT, MALFORMED;
     * answer 4xx/5xx for WEBHOOK_SIGNATURE_INVALID / WEBHOOK_TOO_OLD. Throws when the API cannot be asked right now:
     * answer 5xx and P2Flux sends it again.
     */
    async handleSubscriptionCreated(
      rawBody: string,
      signature: string,
      expect: { salt: string; recipient?: string; /** A dual setup's Tron wallet (createSubscription `tronRecipient`): a Tron signup is checked against it. */ tronRecipient?: string; amountUnits?: string; period?: number } & VerifyWebhookOptions,
    ): Promise<SubscriptionCreatedResult> {
      /* Base salts are decimal; Tron salts are 32 bytes of hex, accepted only for a Tron event (its capability is
       * `p2ts1`), so a Base call with a hex salt throws exactly as before. Read unverified, only to pick the rule. */
      const tronEvent = () => {
        try {
          return tronToken((JSON.parse(rawBody) as { data?: { subscription?: unknown } })?.data?.subscription)
        } catch {
          return false
        }
      }
      const saltOk = typeof expect?.salt === 'string' && (/^\d{1,78}$/.test(expect.salt) || (/^0x[0-9a-fA-F]{64}$/.test(expect.salt) && typeof rawBody === 'string' && tronEvent()))
      if (!expect || !saltOk) throw new TypeError('handleSubscriptionCreated needs the salt createSubscription returned')
      if (typeof rawBody !== 'string') throw new TypeError('handleSubscriptionCreated needs the raw body as a string')
      try {
        await client.verifyWebhook(rawBody, signature ?? '', expect)
      } catch (err) {
        if (err instanceof P2FluxError && err.action === 'INVALID_REQUEST') return { confirmed: false, eventId: '', type: '', reason: err.status }
        throw err
      }
      let event: Record<string, unknown> = {}
      try {
        event = JSON.parse(rawBody) as Record<string, unknown>
      } catch {
        return { confirmed: false, eventId: '', type: '', reason: 'MALFORMED' }
      }
      const eventId = typeof event?.id === 'string' ? event.id : ''
      const type = typeof event?.type === 'string' ? event.type : ''
      const data = (event?.data && typeof event.data === 'object' ? event.data : {}) as Record<string, unknown>
      const no = (reason: string): SubscriptionCreatedResult => ({ confirmed: false, eventId, type, reason })
      if (type !== 'subscription.created') return no('UNKNOWN_EVENT')
      /* A Tron event carries no salt of its own: it is inside the capability (`p2ts1`), read locally first and
       * trusted only once the Tron API accepted that capability as its own (the status call below). */
      const tron = tronToken(data.subscription)
      const capability = tron ? tokenPayload(data.subscription as string) : {}
      /* P2F-DUAL-SUB-001: the Tron signup of a dual Base setup. Its Tron salt is derived from the Base salt (the one you
       * stored), so the capability itself proves which Base setup it came from - checked here, not taken from the event. */
      const dualSalt = tron && /^\d{1,78}$/.test(expect.salt) ? keccak256(new TextEncoder().encode(`p2flux.dual-sub.tron:${expect.salt}`)) : null
      const salt = tron ? (dualSalt !== null && typeof capability.salt === 'string' && capability.salt.toLowerCase() === dualSalt ? expect.salt : capability.salt) : data.salt
      if (typeof data.subscription !== 'string' || typeof data.subscription_id !== 'string' || typeof salt !== 'string') return no('MALFORMED')
      // Read locally first: an event for somebody else's setup costs no API call.
      if (salt.toLowerCase() !== expect.salt.toLowerCase()) return no('NOT_YOUR_SETUP')
      /* A second subscription of one direct Tron setup (H): signed by P2Flux, so `duplicate_of` is the API's word (no status call needed). Not
       * confirmed - no capability handed over, nothing to activate - but named, so the first payment gets refunded. */
      if (typeof data.duplicate_of === 'string') {
        const duplicate = duplicateOf(data.duplicate)
        return { ...no('DUPLICATE_SETUP_USE'), ...(duplicate ? { duplicate } : {}), subscriptionId: data.subscription_id.toLowerCase(), duplicateOf: data.duplicate_of.toLowerCase(), payer: typeof data.payer === 'string' ? (tron ? data.payer : data.payer.toLowerCase()) : '', network: tron ? 'tron' : 'base' }
      }
      // The reference is the API's own token: what IT says the terms are is what a charge will collect.
      let terms: Record<string, unknown>
      try {
        const st = await client.status(data.subscription)
        terms = tron
          ? { salt: capability.salt, recipient: st.raw.recipient, amount_units: capability.amount, period: capability.period }
          : ((st.raw.terms ?? {}) as Record<string, unknown>)
      } catch (err) {
        if (err instanceof P2FluxError && err.action === 'INVALID_REQUEST') return no(err.status)
        throw err
      }
      if (String(terms.salt ?? '').toLowerCase() !== (dualSalt ?? expect.salt).toLowerCase()) return no('NOT_YOUR_SETUP')
      const same = (key: string, want: unknown) => want === undefined || String(terms[key] ?? '').toLowerCase() === String(want).toLowerCase()
      // A Tron signup of a dual setup is paid to your Tron wallet: checked against `tronRecipient` (exactly: base58 is case-sensitive).
      const recipientOk = dualSalt !== null ? expect.tronRecipient === undefined || String(terms.recipient ?? '') === expect.tronRecipient : same('recipient', expect.recipient)
      if (!recipientOk || !same('amount_units', expect.amountUnits) || !same('period', expect.period)) return no('TERMS_MISMATCH')
      const id = data.subscription_id.toLowerCase()
      return {
        confirmed: true,
        eventId,
        type,
        dedupeKey: id,
        subscription: data.subscription,
        subscriptionId: id,
        // A base58 address is case-sensitive: only a Base one is lowercased.
        payer: typeof data.payer === 'string' ? (tron ? data.payer : data.payer.toLowerCase()) : '',
        allowance: typeof data.allowance === 'string' ? (data.allowance as SubscriptionCreatedResult['allowance']) : 'unconfirmed',
        allowanceReady: data.allowance_ready === true,
        ...(typeof data.merchant_ref === 'string' ? { merchantRef: data.merchant_ref } : {}),
        network: tron ? 'tron' : 'base',
      }
    },

    /**
     * The authoritative terms plus the exact EIP-712 payload the customer's wallet must sign.
     *
     * `gasPaymentMode: 'payment_token'` with a `payer` is for a customer holding no native currency:
     * instead of sending an approval they sign one, and this prices the transaction P2Flux will send
     * for them. Both fields or neither - the price is for one specific wallet's allowance, which is
     * why the mode is asked for here rather than when the subscription was created.
     */
    async resolveSubscription(
      setupToken: string,
      options: { gasPaymentMode?: GasPaymentMode; payer?: string } = {},
    ): Promise<ResolvedSubscription> {
      if (tronToken(setupToken)) {
        refuseOnTron({ gasPaymentMode: options.gasPaymentMode })
        const body = await tronPostOrThrow('/v1/subscriptions/resolve', { setup: setupToken, ...(options.payer ? { payer: options.payer } : {}) })
        // Chain, salt and expiry are only inside the setup; `start` and `typed_data` come only with a payer.
        const inside = tokenPayload(setupToken)
        const fees = (body.fees ?? {}) as Record<string, unknown>
        return {
          recipient: body.recipient as string,
          amount: body.amount as string,
          amountUnits: body.amount_units as string,
          period: body.period as number,
          start: body.start as number,
          end: body.end as number,
          token: body.token as string,
          chainId: inside.chain as number,
          contract: body.spender as string,
          salt: inside.salt as string,
          maxGasReimbursement: body.max_gas_reimbursement as string,
          feeBps: fees.fee_bps as number,
          networkFee: fees.network_fee as string,
          networkFeeUnits: fees.network_fee_units as string,
          networkFeeEstimate: null,
          expiresAt: inside.expires_at as number,
          typedData: (body.typed_data ?? {}) as Record<string, unknown>,
          network: 'tron',
          ...(body.used && typeof body.used === 'object' ? { used: { subscriptionId: (body.used as Record<string, unknown>).subscription_id as string, state: (body.used as Record<string, unknown>).state as string } } : {}),
          raw: body,
        }
      }
      const sponsored = options.gasPaymentMode === 'payment_token' && options.payer !== undefined
      const body = await postOrThrow('/v1/subscriptions/resolve', {
        setup_token: setupToken,
        ...(sponsored ? { gas_payment_mode: options.gasPaymentMode, payer: options.payer } : {}),
      })
      return {
        recipient: body.recipient as string,
        amount: body.amount as string,
        amountUnits: body.amount_units as string,
        period: body.period as number,
        start: body.start as number,
        end: body.end as number,
        token: body.token as string,
        chainId: body.chain_id as number,
        contract: body.contract as string,
        salt: body.salt as string,
        maxGasReimbursement: body.max_gas_reimbursement as string,
        feeBps: body.fee_bps as number,
        networkFee: body.network_fee as string,
        networkFeeUnits: body.network_fee_units as string,
        networkFeeEstimate: (body.network_fee_estimate ?? null) as string | null,
        expiresAt: body.expires_at as number,
        typedData: (body.typed_data ?? {}) as Record<string, unknown>,
        ...v2Echo(body),
        ...(body.sponsorship_quote === undefined
          ? {}
          : {
              sponsorship: {
                quote: networkFeeQuote(body.sponsorship_quote as Record<string, unknown>),
                allowancePermit: body.allowance_permit as Record<string, unknown>,
                networkFeeAuthorization: body.network_fee_authorization as Record<string, unknown>,
              },
            }),
        ...refEcho(body),
        raw: body,
      }
    },

    /**
     * Exchange the customer's EIP-712 signature for the `p2s2.` charge capability.
     *
     * The capability is the ONE thing your system stores per subscription - treat it like a
     * credential: encrypted at rest, never in a URL, never in a log. Everything else about the
     * subscription is reconstructed from the chain on demand.
     *
     * One wallet per setup (APIs from Dec 2026, setups made by createSubscription from then on): the first wallet
     * that signs takes the setup; the same wallet again gets the same subscription (safe to retry). Another wallet
     * gets SETUP_ALREADY_USED (action INVALID_REQUEST, `raw.reason` SETUP_USED_BY_OTHER_WALLET): make a NEW setup
     * for it - never a second charge for an order that is already paid. Subscription links are not affected.
     */
    async finalizeSubscription(
      setupToken: string,
      payer: string,
      signature: string,
      /* For a customer with no native currency: the quote and the two signatures from `resolve`.
       * The capability is minted before any of this is spent, so a sponsorship that fails comes
       * back in `sponsorship` rather than as an error - the subscription is real either way. */
      sponsorship?: {
        quote: string
        permitSignature: string
        networkFeeSignature: string
        permitNonce?: string
      },
    ): Promise<FinalizedSubscription> {
      /* Tron's finalize also needs the `start` the buyer signed (from resolve's typed data), which this signature
       * has no place for: a Tron checkout of your own calls p2flux.tron.post('/v1/subscriptions/finalize', ...). */
      baseOnlyCall('finalizeSubscription', setupToken)
      const body = await postOrThrow('/v1/subscriptions/finalize', {
        setup_token: setupToken,
        payer,
        signature,
        ...(sponsorship
          ? {
              sponsorship: {
                quote: sponsorship.quote,
                permit_signature: sponsorship.permitSignature,
                network_fee_signature: sponsorship.networkFeeSignature,
                ...(sponsorship.permitNonce === undefined ? {} : { permit_nonce: sponsorship.permitNonce }),
              },
            }
          : {}),
      })
      const outcome = body.sponsorship as Record<string, unknown> | undefined
      return {
        subscription: body.subscription as string,
        subscriptionId: body.subscription_id as string,
        amount: body.amount as string,
        period: body.period as number,
        end: body.end as number | undefined,
        ...(outcome === undefined
          ? {}
          : {
              sponsorship: {
                status: outcome.status as 'SETTLED' | 'SPONSORSHIP_CONFIRMING' | 'ALREADY_SETTLED' | 'FAILED',
                txHash: outcome.tx_hash as string | undefined,
                code: outcome.code as string | undefined,
                raw: outcome,
              },
            }),
        raw: body,
      }
    },

    /**
     * Attempt one recurring charge. Never throws - inspect `status`/`action`. An unreachable API
     * comes back as NETWORK_ERROR / RETRY_LATER rather than an exception.
     *
     * Safe to retry: the contract allows one charge per billing period, so a repeat call after a
     * timeout or a crash returns ALREADY_CHARGED instead of charging again.
     *
     * `merchantRef`: this charge's own invoice number (same rules as `PaymentTerms.merchantRef`),
     * echoed on the result and by `recoverCharge`. Needs an API with merchant_ref. Send the same merchantRef when retrying a charge: it is echoed from the request (stateless), so a
     * retry with another ref echoes that one.
     */
    async charge(subscriptionRef: string, options: { merchantRef?: string } = {}): Promise<ChargeResult> {
      const tron = tronToken(subscriptionRef)
      /* Tron: `merchantRef` is not sent - the Tron charge takes the capability only (core e209537 /v1/charges). It is
       * your own label for this renewal: keep it on your side; the renewal itself goes ahead. */
      return chargeAt('/v1/charges', {
        subscription: subscriptionRef,
        ...(options.merchantRef === undefined || tron ? {} : { merchant_ref: options.merchantRef }),
      }, tron)
    },

    /**
     * Tron: the merchant's own look at a subscription its buyer registered through its setup - `pending` until
     * the buyer paid period 0, then `active` with `subscription`, the capability `charge()` renews with. For a
     * buyer who closed the tab before your page heard of it. Needs a merchant token for the receiving wallet
     * (or a partner key). Base has no such call: its capability comes from the checkout or the webhook.
     */
    async subscriptionRegistered(input: { subscriptionId: string; network: 'tron' }): Promise<{
      network: Network
      subscriptionId: string
      state: 'pending' | 'active'
      subscription?: string
      nextChargeAt?: number
      merchantRef?: string
      /** A second subscription of the same setup (the first's id): never activate or renew it - `charge()` is refused (STOP_SUBSCRIPTION). */
      duplicateOf?: string
      /** With `duplicateOf`: the evidence for the manual refund. */
      duplicate?: DuplicateSubscription
      raw: Record<string, unknown>
    }> {
      if (input?.network !== 'tron') throw new TypeError("subscriptionRegistered is a Tron call: pass network: 'tron'")
      const body = await tronPostOrThrow('/v1/subscriptions/registered', { subscription_id: input.subscriptionId })
      return {
        network: 'tron',
        subscriptionId: body.subscription_id as string,
        state: body.state as 'pending' | 'active',
        ...(typeof body.subscription === 'string' ? { subscription: body.subscription } : {}),
        ...(typeof body.next_charge_at === 'number' ? { nextChargeAt: body.next_charge_at } : {}),
        ...refEcho(body),
        ...(typeof body.duplicate_of === 'string' ? { duplicateOf: body.duplicate_of } : {}),
        ...(duplicateOf(body.duplicate) ? { duplicate: duplicateOf(body.duplicate)! } : {}),
        raw: body,
      }
    },

    /**
     * Tron: what became of a direct subscription setup, by its setup token - read only, no merchant token needed,
     * also after the token expired. For a cron that missed `subscription.created` (closed tab, site down): mark the
     * signup paid only when `subscribed` (period 0 paid AND confirmed) and NOT `duplicateOf`; take period 0 from
     * `firstCharge`. It never returns the capability: get that with `redeliverSubscriptionCreated` or
     * `subscriptionRegistered` (merchant token). `duplicates`: other subscriptions of the same setup - refund their
     * first payment by hand; never activate them. `payer` only with a merchant token (or partner key). Records are
     * kept 7 days unpaid, 30 days after you fetched an active one (else until its terms end); then `state: 'unknown'`.
     * Dual setup: pass its Tron token or the Base setup token (`p2setup2.`) itself - either asks the Tron API about the
     * setup's Tron subscription (a Base setup without a Tron wallet: INVALID_SETUP_TOKEN).
     */
    async subscriptionBySetup(setup: string): Promise<SubscriptionBySetup> {
      if (!tronSetupOrDual(setup)) throw new TypeError('subscriptionBySetup is a Tron call: pass a Tron setup token (p2tsetup1.) or the Base token of a dual setup (p2setup2.)')
      const body = await tronPostOrThrow('/v1/subscriptions/by-setup', { setup })
      return {
        network: 'tron',
        subscribed: body.subscribed === true,
        state: body.state as SubscriptionBySetup['state'],
        ...setupSubscriptionOf(body),
        ...(Array.isArray(body.duplicates) ? { duplicates: (body.duplicates as Record<string, unknown>[]).map((d) => ({ subscriptionId: d.subscription_id as string, state: d.state as SetupSubscription['state'], ...setupSubscriptionOf(d) })) } : {}),
        ...refEcho(body),
        setupExpiresAt: body.setup_expires_at as number,
        raw: body,
      }
    },

    /**
     * Tron: send the setup's `subscription.created` again - the SAME event (same id, same subscription, same
     * capability), also after its retries ran out; never a new subscription. Needs this client's merchant token for
     * the receiving wallet (or a partner key). Refused: EXCHANGE_NOT_SELLER (reason MERCHANT_TOKEN_REQUIRED),
     * PERMISSION_NOT_FOUND (reason NOT_SUBSCRIBED: nothing paid and confirmed yet), INVALID_REQUEST (reason
     * NO_NOTIFY_URL), RATE_LIMITED (3 an hour per subscription). Answer it with `handleSubscriptionCreated`.
     * Dual setup: its Tron token or the Base setup token (`p2setup2.`) - the event of the setup's Tron subscription.
     */
    async redeliverSubscriptionCreated(setup: string): Promise<{ network: 'tron'; subscriptionId: string; eventId: string; queued: boolean; raw: Record<string, unknown> }> {
      if (!tronSetupOrDual(setup)) throw new TypeError('redeliverSubscriptionCreated is a Tron call: pass a Tron setup token (p2tsetup1.) or the Base token of a dual setup (p2setup2.)')
      const body = await tronPostOrThrow('/v1/subscriptions/redeliver', { setup })
      return { network: 'tron', subscriptionId: body.subscription_id as string, eventId: body.event_id as string, queued: body.queued === true, raw: body }
    },

    /**
     * The Tron API itself, for what this client does not wrap: `post(path, body)` answers the body or throws
     * P2FluxError as every other call does. Checkout internals (GasFree, push fee, energy) are not wrapped on purpose.
     */
    tron: {
      post: (path: string, body: Record<string, unknown> = {}) => {
        // A path only: no host, no `..`, no `//` - the merchant token and partner key go wherever the URL points.
        if (!/^\/v1(\/[a-z0-9_-]+)+$/.test(path)) throw new TypeError("tron.post needs an API path such as '/v1/subscriptions/finalize'")
        return tronPostOrThrow(path, body)
      },
    },

    // --- payment links -----------------------------------------------------------------------

    /**
     * Create a payment link - nothing is stored. Send `checkoutLink('link', link.link)` to buyers
     * (e-mail, chat, QR); keep `link.manage` for yourself.
     */
    async createPaymentLink(terms: PaymentLinkTerms): Promise<PaymentLink> {
      const tron = TRON_ADDRESS.test(terms.recipient)
      if (tron) refuseOnTron({ gasPaymentMode: terms.gasPaymentMode, privatePayment: terms.privatePayment, confirmation: terms.confirmation, tronRecipient: terms.tronRecipient, dual: terms.dual, single: terms.single })
      const body = await api(tron).postOrThrow('/v1/links', {
        kind: terms.kind,
        recipient: terms.recipient,
        amount: terms.amount,
        ...(terms.label === undefined ? {} : { label: terms.label }),
        ...(terms.expiresAt === undefined ? {} : { expires_at: terms.expiresAt }),
        ...(terms.gasPaymentMode === undefined ? {} : { gas_payment_mode: terms.gasPaymentMode }),
        ...(terms.period === undefined ? {} : { period: terms.period }),
        ...(terms.periods === undefined ? {} : { periods: terms.periods }),
        ...(terms.suspendAfterDays === undefined ? {} : { suspend_after_days: terms.suspendAfterDays }),
        ...(terms.notifyUrl === undefined ? {} : { notify_url: terms.notifyUrl }),
        ...(terms.returnUrl === undefined ? {} : { return_url: terms.returnUrl }),
        ...(terms.privatePayment === undefined ? {} : { private_payment: terms.privatePayment }),
        ...(terms.merchantRef === undefined ? {} : { merchant_ref: terms.merchantRef }),
        ...(terms.confirmation === undefined ? {} : { confirmation: terms.confirmation }),
        ...(terms.tronRecipient === undefined ? {} : { tron_recipient: terms.tronRecipient }),
        ...(terms.notifyDuplicates === undefined ? {} : { notify_duplicates: terms.notifyDuplicates }),
        ...(terms.dual === undefined ? {} : { dual: terms.dual }),
        ...(terms.single === undefined ? {} : { single: terms.single }),
      })
      return {
        ...linkTerms(body),
        link: body.link as string,
        manage: body.manage as string,
        ...(body.notify_url ? { notifyUrl: body.notify_url as string } : {}),
        ...(body.checkout_url ? { checkoutUrl: body.checkout_url as string } : {}),
        ...(body.notify_duplicates === true ? { notifyDuplicates: true as const } : {}),
        raw: body,
      }
    },

    /**
     * What a buyer's checkout does with a link: an intent (one-time kinds) or a setup token
     * (subscriptions). Only needed for a checkout of your own; the P2Flux checkout calls it itself.
     */
    async openPaymentLink(link: string, payer?: string): Promise<Record<string, unknown>> {
      return api(tronToken(link)).postOrThrow('/v1/links/open', { link, ...(payer ? { payer } : {}) })
    },

    /**
     * For a checkout of your own: join a subscription link with the capability the buyer just signed
     * (finalizeSubscription). P2Flux charges the first period at once and keeps the subscription only
     * when that charge landed or is on its way. Same answers as `charge()`, never throws.
     */
    async subscribePaymentLink(link: string, subscriptionRef: string): Promise<ChargeResult & { collectedBy?: 'p2flux' | 'merchant' }> {
      // Tron's link subscribe takes the setup and the buyer's signature, not a capability: p2flux.tron.post.
      baseOnlyCall('subscribePaymentLink', link, subscriptionRef)
      const result = await chargeAt('/v1/links/subscribe', { link, subscription: subscriptionRef })
      const by = result.raw.collected_by as 'p2flux' | 'merchant' | undefined
      return { ...result, ...(by ? { collectedBy: by } : {}) }
    },

    /** What a link has collected. With `{ manage }`: who paid, every payment, every subscriber. */
    async paymentLinkStatus(token: { link: string } | { manage: string }): Promise<PaymentLinkStatus> {
      const body = await api(tronToken((token as { link?: string }).link ?? (token as { manage?: string }).manage)).postOrThrow('/v1/links/status', token)
      return {
        ...linkTerms(body),
        state: body.state as 'open' | 'expired',
        ...(body.link ? { link: body.link as string } : {}),
        ...(body.code ? { code: body.code as string } : {}),
        ...(body.final === undefined ? {} : { final: body.final as boolean }),
        ...(body.truncated === undefined ? {} : { truncated: body.truncated as boolean }),
        ...(body.paid === undefined ? {} : { paid: body.paid as boolean }),
        ...(body.payment ? { payment: linkPayment(body.payment as Record<string, unknown>) } : {}),
        ...(body.payments ? { payments: (body.payments as Record<string, unknown>[]).map(linkPayment) } : {}),
        ...(Array.isArray(body.duplicates)
          ? { duplicates: (body.duplicates as Record<string, unknown>[]).map((d) => ({ ...linkPayment(d), refundNeeded: d.refund_needed !== false, ...refundStateOf(d) })) }
          : {}),
        ...(body.complete === undefined ? {} : { complete: body.complete as boolean }),
        ...(body.subscribers
          ? {
              subscribers: (body.subscribers as Record<string, unknown>[]).map((s) => ({
                subscriptionId: s.subscription_id as string,
                payer: s.payer as string,
                state: s.state as PaymentLinkSubscriber['state'],
                startedAt: s.started_at as number,
                lastPeriod: s.last_period as number,
                ...(typeof s.paid_count === 'number' ? { paidCount: s.paid_count } : {}),
                ...(s.last_tx ? { lastTx: s.last_tx as string } : {}),
                ...(s.next_attempt_at ? { nextAttemptAt: s.next_attempt_at as number } : {}),
                ...(s.last_code ? { lastCode: s.last_code as string } : {}),
                ...(s.network === 'base' || s.network === 'tron' ? { network: s.network } : {}),
              })),
            }
          : {}),
        raw: body,
      }
    },

    /** "Collect now" for one subscriber of your subscription link. Same answers as `charge()`. */
    async collectPaymentLink(manage: string, subscriptionId: string): Promise<ChargeResult> {
      return chargeAt('/v1/links/collect', { manage, subscription_id: subscriptionId }, tronToken(manage))
    },

    /** Stop collecting one subscriber (reversible with `collectPaymentLink`). Only the buyer can revoke on chain. */
    async stopPaymentLink(manage: string, subscriptionId: string): Promise<{ subscriptionId: string; state: string }> {
      const body = await api(tronToken(manage)).postOrThrow('/v1/links/stop', { manage, subscription_id: subscriptionId })
      return { subscriptionId: body.subscription_id as string, state: body.state as string }
    },

    /** Current state, read straight from the chain. Use it to reconcile after downtime. */
    async status(subscriptionRef: string): Promise<SubscriptionStatus> {
      if (tronToken(subscriptionRef)) {
        // Tron states periods as numbers (current_period, last_charged_period, next_charge_at unix seconds).
        const body = await tronPostOrThrow('/v1/subscriptions/status', { subscription: subscriptionRef })
        const current = typeof body.current_period === 'number' ? body.current_period : -1
        const last = typeof body.last_charged_period === 'number' ? body.last_charged_period : -1
        /* The answer has no start, but next_charge_at is start + (last + 1) * period, so the current period's bounds
         * follow from the API's own numbers. Before the first period (current -1) there are none, as on Base. */
        const iso = (t: number) => new Date(t * 1000).toISOString()
        const period = typeof body.period === 'number' ? body.period : 0
        const start = typeof body.next_charge_at === 'number' && period > 0 ? body.next_charge_at - (last + 1) * period : null
        const bounds = start !== null && current >= 0 ? { periodStart: iso(start + current * period), periodEnd: iso(start + (current + 1) * period) } : { periodStart: null, periodEnd: null }
        return {
          active: body.revoked !== true && body.ended !== true,
          revoked: body.revoked === true,
          expired: body.ended === true,
          due: body.due === true,
          chargedThisPeriod: current >= 0 && last >= current,
          subscriptionId: body.subscription_id as string,
          periodIndex: current >= 0 ? current : null,
          ...bounds,
          nextPeriodAt: typeof body.next_charge_at === 'number' ? iso(body.next_charge_at) : null,
          // Tron states only whether the allowance covers one renewal now (allowanceOk), never "unlimited".
          allowanceUnlimited: false,
          ...refEcho(body),
          network: 'tron',
          allowanceOk: body.allowance_ok === true,
          balanceOk: body.balance_ok === true,
          raw: body,
        }
      }
      const body = await postOrThrow('/v1/subscriptions/status', { subscription: subscriptionRef })
      return {
        active: body.active as boolean,
        revoked: body.revoked as boolean,
        expired: body.expired as boolean,
        due: body.due as boolean,
        chargedThisPeriod: body.charged_this_period as boolean,
        subscriptionId: body.subscription_id as string,
        periodIndex: body.period_index as number | null,
        periodStart: body.period_start as string | null,
        periodEnd: body.period_end as string | null,
        nextPeriodAt: body.next_period_at as string | null,
        allowanceUnlimited: body.allowance_unlimited as boolean,
        ...refEcho(body),
        network: networkOf(body, false),
        raw: body,
      }
    },

    /**
     * Find the transaction that settled an intent, when its hash was lost.
     *
     * The failure this is for: the checkout window dies between the wallet returning a hash and
     * your server recording it. The money has moved, your order looks unpaid, and you have no
     * transaction to reconcile against. Give this the intent and it finds the settlement on chain -
     * you supply no hash and no hint of any kind, and the match is bound to the exact payment the
     * intent describes, so it can never hand you somebody else's transaction.
     *
     * Safe to call on a schedule for any order you are unsure about; it is pure reads and
     * idempotent. It also works long after the intent expired, because expiry stops a payment being
     * STARTED and says nothing about one that already happened.
     *
     * `found: false` with `PAYMENT_NOT_FOUND` means no settlement existed as of the block this was
     * computed at - NOT that the buyer will never pay. The contract does not enforce your intent's
     * expiry, so a slow wallet can still settle afterwards and a later call will find it. Stop
     * polling when your own business rules say to, never on the strength of one not-found.
     */
    async recoverPayment(intent: string): Promise<RecoveredPayment> {
      // Tron has one call for both: verify without a transaction id searches for the payment.
      if (tronToken(intent)) {
        const v = await client.verifyPayment(intent, '')
        if (v.valid) return { found: true, txHash: v.txHash, valid: true, action: 'SUCCESS', amount: v.amount, ...merchantRefOf(v.raw), network: v.network, ...(v.txId ? { txId: v.txId } : {}), ...orderPayments(v.raw), raw: v.raw }
        // Settling is found, as Base answers it (PAYMENT_CONFIRMING: ask again); Tron names no transaction yet then.
        return { found: v.code === 'PAYMENT_CONFIRMING', valid: false, status: v.code, action: v.action, network: v.network, ...(v.status ? { orderStatus: v.status } : {}), ...paymentWindow(v.raw), raw: v.raw }
      }
      const { httpStatus, body } = await post('/v1/payments/recover', { intent })
      const status = ((body.code as string) ?? (body.error as string) ?? undefined) as ChargeStatus | undefined

      /* A payment that has not settled, and one that is still confirming, are both ANSWERS. Only a
       * broken request or a broken deployment throws. */
      if (httpStatus >= 400 && status !== 'PAYMENT_NOT_FOUND' && status !== 'PAYMENT_CONFIRMING') {
        throw new P2FluxError(status ?? 'INTERNAL_ERROR', ACTIONS[status ?? ''] ?? 'RETRY_LATER', body)
      }

      return {
        found: body.found === true,
        txHash: body.tx_hash as string | undefined,
        valid: body.valid === true,
        status,
        action: (status ? (ACTIONS[status] ?? 'RETRY_LATER') : 'SUCCESS') as MerchantAction,
        amount: body.amount as string | undefined,
        asOfBlock: body.as_of_block as string | undefined,
        ...merchantRefOf(body),
        network: networkOf(body, false),
        ...txIdOf(body, networkOf(body, false)),
        ...orderPayments(body),
        raw: body,
      }
    },

    /**
     * The transaction that charged one recurring period, when its hash was lost.
     *
     * `ALREADY_CHARGED` proves a period was collected and names no transaction: P2Flux stores
     * nothing, so the hash lives only in the contract's log. Without it a paid period cannot be
     * attributed to an order, audited, or refunded - refunds start from the original settlement.
     *
     * The period index is required and exact. There is no "current period" form, because you are
     * reconciling one specific collection - today, or a year from now - and the answer must not
     * move under you. Take it from the charge result or from `status()`.
     *
     * A `hint` (your own attempt time or block) narrows the search and can never turn a miss into a
     * hit. Omitting it is always safe.
     */
    async recoverCharge(
      subscriptionRef: string,
      periodIndex: number,
      hint?: ChargeRecoveryHint,
    ): Promise<RecoveredCharge> {
      // Tron: `status()` shows the last charged period, and a repeated charge() answers ALREADY_CHARGED.
      baseOnlyCall('recoverCharge', subscriptionRef)
      const payload: Record<string, unknown> = { subscription: subscriptionRef, period_index: periodIndex }
      const wire = {
        ...(hint?.attemptedAt === undefined ? {} : { attempted_at: hint.attemptedAt }),
        ...(hint?.block === undefined ? {} : { block: hint.block }),
      }
      if (Object.keys(wire).length > 0) payload.hint = wire

      const { httpStatus, body } = await post('/v1/charges/recover', payload)
      const status = ((body.code as string) ?? (body.error as string) ?? undefined) as ChargeStatus | undefined

      /* A period that was never collected, and one still confirming, are both ANSWERS - the same
       * rule recoverPayment() follows. Only a broken request or a broken deployment throws. */
      if (httpStatus >= 400 && status !== 'PAYMENT_NOT_FOUND' && status !== 'PAYMENT_CONFIRMING') {
        throw new P2FluxError(status ?? 'INTERNAL_ERROR', ACTIONS[status ?? ''] ?? 'RETRY_LATER', body)
      }

      return {
        found: body.found === true,
        subscriptionId: body.subscription_id as string | undefined,
        periodIndex: body.period_index as number | undefined,
        txHash: body.tx_hash as string | undefined,
        blockNumber: body.block_number as string | undefined,
        payer: body.payer as string | undefined,
        recipient: body.recipient as string | undefined,
        netUnits: body.net_units as string | undefined,
        feeUnits: body.fee_units as string | undefined,
        networkFeeUnits: body.network_fee_units as string | undefined,
        amountUnits: body.amount_units as string | undefined,
        status,
        action: (status ? (ACTIONS[status] ?? 'RETRY_LATER') : 'SUCCESS') as MerchantAction,
        asOfBlock: body.as_of_block as string | undefined,
        ...refEcho(body),
        raw: body,
      }
    },

    /**
     * A session for restoring the token allowance one subscription needs.
     *
     * `INSUFFICIENT_ALLOWANCE` is not a dead subscription: the authorization the customer signed is
     * intact and you can still collect. What ran short is the ERC-20 allowance, and the fix is one
     * `approve()` from the customer's own wallet - no new signature, no new subscription. Hand them
     * `<checkout>/#/approve/<approveToken>`, wait for `p2flux.allowance.restored`, then charge the
     * SAME subscription again.
     */
    async createAllowanceRestoreSession(subscriptionRef: string): Promise<AllowanceRestoreSession> {
      baseOnlyCall('createAllowanceRestoreSession', subscriptionRef)
      const body = await postOrThrow('/v1/allowances/restore/session', { subscription: subscriptionRef })
      return {
        approveToken: body.approve_token as string,
        expiresAt: body.expires_at as number,
        payer: body.payer as string,
        subscriptionId: body.subscription_id as string,
        raw: body,
      }
    },

    /**
     * Read an allowance-restore session back: what to approve, and who must approve it.
     *
     * Browser-side, like the other resolve calls. The transaction is the customer's own standard
     * ERC-20 `approve()`, and the spender comes from here rather than from anything the page was
     * opened with.
     */
    async resolveAllowanceRestore(
      approveToken: string,
      /* With `payment_token` the response also carries a price and the two messages the customer
       * signs, and P2Flux sends the transaction. Without it, nothing changes: the customer's own
       * wallet sends the `approve()`. */
      gasPaymentMode?: GasPaymentMode,
    ): Promise<AllowanceRestoreTerms> {
      baseOnlyCall('resolveAllowanceRestore', approveToken)
      const body = await postOrThrow('/v1/allowances/restore/resolve', {
        approve_token: approveToken,
        ...(gasPaymentMode === undefined ? {} : { gas_payment_mode: gasPaymentMode }),
      })
      return {
        chainId: body.chain_id as number,
        token: body.token as string,
        spender: body.spender as string,
        payer: body.payer as string,
        subscriptionId: body.subscription_id as string,
        requiredUnits: body.required_units as string,
        approveUnits: (body.approve_units as string | null | undefined) ?? null,
        expiresAt: body.expires_at as number,
        gasPaymentMode: (body.gas_payment_mode ?? 'native') as GasPaymentMode,
        ...(body.sponsorship_quote === undefined
          ? {}
          : { sponsorshipQuote: networkFeeQuote(body.sponsorship_quote as Record<string, unknown>) }),
        raw: body,
      }
    },

    /**
     * A short-lived cancel token safe to hand to the customer's BROWSER (`#/cancel/<cancel_token>`).
     *
     * The `p2s2.` capability must never reach the customer's browser - it can charge them. This
     * token can only read the subscription and prepare its cancellation, and it expires on its own.
     */
    async createCancellationSession(subscriptionRef: string): Promise<CancellationSession> {
      // Tron has no hosted cancel session: prepareSubscriptionCancellation gives the buyer's revoke call.
      baseOnlyCall('createCancellationSession', subscriptionRef)
      const body = await postOrThrow('/v1/subscriptions/revoke/session', { subscription: subscriptionRef })
      return {
        cancelToken: body.cancel_token as string,
        expiresAt: body.expires_at as number,
        subscriptionId: body.subscription_id as string,
        payer: body.payer as string,
        raw: body,
      }
    },

    /** Calldata that cancels this one subscription. Only the customer's wallet can send it. */
    async prepareSubscriptionCancellation(subscriptionRef: string): Promise<PreparedTransaction> {
      if (tronToken(subscriptionRef)) {
        // Tron: the recurring contract's `revoke(auth)` call; `description` is its function signature.
        const body = await tronPostOrThrow('/v1/subscriptions/revoke/prepare', { subscription: subscriptionRef })
        return {
          chainId: tokenPayload(subscriptionRef).chain as number,
          to: body.contract as string,
          data: body.data as string,
          description: body.function as string,
          payer: body.payer as string,
          network: 'tron',
        }
      }
      const body = await postOrThrow('/v1/subscriptions/revoke/prepare', { subscription: subscriptionRef })
      return {
        chainId: body.chain_id as number,
        to: body.to as string,
        data: body.data as string,
        description: body.description as string,
        payer: body.payer as string,
      }
    },

    /**
     * Lock the terms of a refund, so the merchant's wallet can send it.
     *
     * A refund is a plain USDC transfer from the merchant's own wallet to the buyer's own wallet.
     * There is no refund contract, no relayer and no P2Flux custody in the path; P2Flux charges no
     * refund fee and returns none of its original commission, and the merchant pays the gas.
     *
     * `amountUnits` is micro-USDC as an integer string - `'2500000'` for 2.50. Floats are refused,
     * because a partial refund computed in floating point is a rounding bug waiting for an audit.
     * The maximum is the commercial amount the buyer actually paid, so a full refund means the
     * merchant absorbs the original P2Flux fee.
     *
     * **One open refund per payment** (APIs from Dec 2026): while one is open, the same amount answers the
     * SAME refund token, and another amount throws `REFUND_IN_PROGRESS` (action WAIT) - read its terms with
     * `refundInProgress(err)` and show them, never retry blindly. That guards one open refund, not your
     * history: older APIs prepare a second refund happily, and a transfer sent outside P2Flux cannot be
     * stopped. Keep one refund per payment in your own records too - reserve the order row atomically, then
     * prepare. The hosted refund page reserves the refund right before the wallet sends (`/v1/refunds/reserve`,
     * the page's own call: nothing for your server to do).
     *
     * `{ intent, refundReference }` names one payment of a dual order (its Tron payment, or a duplicate) by
     * the `refundReference` verify/recover gave it.
     */
    async prepareRefund(original: RefundOriginal | RefundByReference, amountUnits: string): Promise<RefundPreparation> {
      const tron = tronOriginal(original)
      const body = tron
        ? await tronPostOrThrow('/v1/refunds/prepare', { ...tronRefundBody(original), amount: amountUnits })
        : await postOrThrow('/v1/refunds/prepare', { ...refundBody(original), amount: amountUnits })
      const transfer = body.transfer as Record<string, unknown> | undefined
      return {
        refundToken: body.refund_token as string,
        chainId: body.chain_id as number,
        token: body.token as string,
        merchant: body.merchant as string,
        payer: body.payer as string,
        originalAmount: body.original_amount as string,
        originalAmountUnits: body.original_amount_units as string,
        refundAmount: body.refund_amount as string,
        refundAmountUnits: body.refund_amount_units as string,
        expiresAt: body.expires_at as number,
        network: networkOf(body, tron),
        ...(transfer && typeof transfer === 'object'
          ? { transfer: { from: transfer.from as string, contract: transfer.contract as string, function: transfer.function as string, to: transfer.to as string, amountUnits: transfer.amount_units as string } }
          : {}),
        ...(typeof body.refunded_units === 'string' ? { refundedUnits: body.refunded_units } : {}),
        ...(typeof body.checkout_url === 'string' ? { checkoutUrl: body.checkout_url } : {}),
        ...(typeof body.refund_reference === 'string' ? { refundReference: body.refund_reference } : {}),
        raw: body,
      }
    },

    /**
     * Did the refund actually happen, and has it settled?
     *
     * Takes the ORIGINAL settlement rather than the prepare token, deliberately: a refund may need
     * reconciling hours or days later - after a crash, or a support ticket - and a fifteen-minute
     * bearer token cannot answer that. Everything is re-derived from the chain on every call.
     *
     * A transaction hash is not a refund. This checks the receipt carries exactly one USDC transfer
     * from the original merchant to the original payer for exactly this amount, matched by EVENT
     * rather than by transaction sender - so a Safe or a smart account executing on the merchant's
     * behalf verifies correctly.
     *
     * Never throws for a refund that is merely still confirming: that comes back as
     * `confirming: true`, and the correct response is to poll this same hash.
     */
    async verifyRefund(
      original: RefundOriginal | RefundByReference,
      amountUnits: string,
      refundTxHash: string,
    ): Promise<RefundVerification> {
      const tron = tronOriginal(original)
      const { httpStatus, body } = tron
        ? await tronRequest('/v1/refunds/verify', { ...tronRefundBody(original), refund_amount: amountUnits, refund_tx_id: bareTx(refundTxHash) })
        : await post('/v1/refunds/verify', {
            ...refundBody(original),
            refund_amount: amountUnits,
            // A Tron refund's id without 0x (a dual order's Tron payment refunded by reference): Base needs the 0x.
            refund_tx_hash: 'refundReference' in original && /^[0-9a-fA-F]{64}$/.test(refundTxHash) ? `0x${refundTxHash}` : refundTxHash,
          })
      // Tron answers a refund still settling as `CONFIRMING`: the same state as Base's REFUND_CONFIRMING.
      const status = (tron && body.status === 'CONFIRMING' ? 'REFUND_CONFIRMING' : ((body.status as string) ?? (body.error as string) ?? 'INTERNAL_ERROR')) as ChargeStatus

      /* Confirming is not an error, whatever the HTTP status says. A merchant loop that had to
       * catch an exception to learn "wait a moment" is a loop that eventually refunds twice.
       *
       * The API answers 409 for this as of 2026-08-21, matching PAYMENT_CONFIRMING; it previously
       * answered 400. The check stays keyed on the CODE rather than the status so both answers
       * behave identically and an older deployment keeps working. */
      if (httpStatus >= 400 && status !== 'REFUND_CONFIRMING') {
        throw new P2FluxError(status, ACTIONS[status] ?? (tron ? (body.action as MerchantAction | undefined) : undefined) ?? 'RETRY_LATER', body)
      }

      return {
        refunded: status === 'REFUNDED',
        confirming: status === 'REFUND_CONFIRMING',
        status,
        action: ((body.action as MerchantAction) ?? ACTIONS[status] ?? 'RETRY_LATER') as MerchantAction,
        /* The verify response names these `refund_*`. Reading `tx_hash`/`amount` here - the keys the
         * CHARGE response uses - meant both were silently undefined on every successful refund. */
        txHash: (body.refund_tx_hash ?? (typeof body.refund_tx_id === 'string' ? `0x${body.refund_tx_id}` : undefined)) as string | undefined,
        amount: body.refund_amount as string | undefined,
        ...refEcho(body),
        network: networkOf(body, tron),
        ...txIdOf(body, networkOf(body, tron), 'refund_tx_hash', 'refund_tx_id'),
        ...(typeof body.refunded_units === 'string' ? { refundedUnits: body.refunded_units } : {}),
        ...(body.refund_state === 'refunded' || body.refund_state === 'partially_refunded' ? { refundState: body.refund_state } : {}),
        ...(typeof body.refund_reference === 'string' ? { refundReference: body.refund_reference } : {}),
        raw: body,
      }
    },

    /** What a refund token authorizes, read back by the page that holds it. */
    async resolveRefund(refundToken: string): Promise<ResolvedRefund> {
      const tron = tronToken(refundToken)
      const body = await api(tron).postOrThrow('/v1/refunds/resolve', { refund_token: refundToken })
      return {
        chainId: body.chain_id as number,
        token: body.token as string,
        merchant: body.merchant as string,
        payer: body.payer as string,
        amount: body.amount as string,
        amountUnits: body.amount_units as string,
        expiresAt: body.expires_at as number,
        ...(tron ? { network: 'tron' as const } : {}),
        raw: body,
      }
    },

    /**
     * What P2Flux did with the webhooks of one payment (`{ intent }`) or one payment link
     * (`{ manage }`): every event, every attempt's time, HTTP status (0 = no answer) and duration,
     * and when the next try is due. Kept 7 days; no bodies, no URLs.
     */
    async webhookDeliveries(token: { intent: string } | { manage: string }): Promise<WebhookDeliveries> {
      const body = await api(tronToken((token as { intent?: string }).intent ?? (token as { manage?: string }).manage)).postOrThrow('/v1/webhooks/deliveries', token)
      return {
        events: ((body.events ?? []) as Record<string, unknown>[]).map((e) => ({
          id: e.id as string,
          type: e.type as string,
          createdAt: e.created_at as number,
          attempts: ((e.attempts ?? []) as Record<string, unknown>[]).map((a) => ({
            at: a.at as number,
            status: a.status as number,
            durationMs: a.duration_ms as number,
          })),
          nextAt: (e.next_at ?? null) as number | null,
          outcome: e.outcome as string,
        })),
        raw: body,
      }
    },

    /**
     * "Retry now" for one webhook event that is still pending (see `webhookDeliveries`): P2Flux
     * sends it at once instead of at its next scheduled try. At most 3 times per event per hour.
     */
    async redeliverWebhook(token: { intent: string } | { manage: string }, eventId: string): Promise<Record<string, unknown>> {
      return api(tronToken((token as { intent?: string }).intent ?? (token as { manage?: string }).manage)).postOrThrow('/v1/webhooks/redeliver', { ...token, event_id: eventId })
    },

    /**
     * Calldata that removes the token allowance entirely - stops every P2Flux subscription.
     * `contractVersion: 2` removes the allowance given to RecurringV2 instead (v2 subscriptions).
     */
    async prepareAllowanceRevocation(options: { contractVersion?: ContractVersion } = {}): Promise<PreparedTransaction> {
      const body = await postOrThrow(
        '/v1/allowances/revoke/prepare',
        options.contractVersion === undefined ? {} : { contract_version: options.contractVersion },
      )
      return {
        chainId: body.chain_id as number,
        to: body.to as string,
        data: body.data as string,
        description: body.description as string,
        ...v2Echo(body),
        ...(typeof body.spender === 'string' ? { spender: body.spender } : {}),
      }
    },

    /**
     * Answer a webhook from P2Flux (the body of the POST to your `notifyUrl`, as a string or parsed).
     *
     * A notification is a hint, never a proof: it carries no secret. This asks the API again - verify
     * for a payment, the manage view for a subscription - and checks the answer belongs to YOUR order:
     * pass the `reference` you stored with the order (createPayment), or your payment link's `linkId`
     * (plus its `manage` token for subscription events).
     *
     * - `payment.paid` confirmed: fulfil idempotently on `dedupeKey` (`reference:txHash`, from the API's
     *   verdict - never the event's own id, which anyone can make up).
     * - `subscription.charged` confirmed: the subscriber is paid through `subscriber.lastPeriod`; grant
     *   access up to there (idempotent on `dedupeKey`), never "one more period per event".
     * - `subscription.updated` confirmed: apply `subscriber.state` as it is now (no `dedupeKey`: setting a
     *   state twice is harmless, skipping one is not).
     * - `payment.duplicate` is NEVER confirmed (reason DUPLICATE_PAYMENT): a second payment of a paid order. With
     *   `duplicate` (checked with the API): record it once, on `duplicate.refundReference`, as a refund due.
     *
     * Answer the POST with a 2xx when this returns. It THROWS when the answer is not final yet (a payment
     * still confirming, the API busy or unreachable): answer with a 5xx then, and P2Flux sends it again.
     * A wrong, forged or replayed event returns `confirmed: false`, and when the event does not even name
     * your order nothing is asked of the API. TypeError on a missing or malformed `expect`.
     *
     * Optional `expect.signature`: the `p2flux-signature` header. Given, the raw body (a string) is
     * checked first (`verifyWebhook`, with `keys` / `toleranceSec` as there) and a bad or stale one
     * returns `confirmed: false` with reason WEBHOOK_SIGNATURE_INVALID / WEBHOOK_TOO_OLD: answer those
     * with a 4xx/5xx, never a 2xx, so the event is sent again and shows in the delivery history.
     * `signature` undefined or null (no header: an API before the signing release) checks the event
     * unsigned - accepted only because the API's verdict decides, never the event body.
     */
    async handleNotification(
      notification: string | Record<string, unknown>,
      expect: { reference?: string; linkId?: string; manage?: string; signature?: string } & Omit<VerifyWebhookOptions, 'now'>,
    ): Promise<NotificationResult> {
      if (!expect || (!expect.reference && !expect.linkId)) throw new TypeError('handleNotification needs expect.reference or expect.linkId')
      // A malformed id would match too much ("0x" is a prefix of every reference).
      if (expect.reference && !/^0x[0-9a-fA-F]{64}$/.test(expect.reference)) throw new TypeError('expect.reference must be the 32-byte reference from createPayment')
      if (expect.linkId && !/^0x[0-9a-fA-F]{32}$/.test(expect.linkId)) throw new TypeError('expect.linkId must be the 16-byte link id')
      if (expect.signature != null) {
        if (typeof notification !== 'string') throw new TypeError('expect.signature needs the raw body as a string')
        try {
          await client.verifyWebhook(notification, expect.signature, expect)
        } catch (err) {
          if (err instanceof P2FluxError && err.action === 'INVALID_REQUEST') return { confirmed: false, eventId: '', type: '', reason: err.status }
          throw err
        }
      }
      let event: Record<string, unknown>
      try {
        event = typeof notification === 'string' ? (JSON.parse(notification) as Record<string, unknown>) : notification
      } catch {
        return { confirmed: false, eventId: '', type: '', reason: 'MALFORMED' }
      }
      const eventId = typeof event?.id === 'string' ? event.id : ''
      const type = typeof event?.type === 'string' ? event.type : ''
      const data = (event?.data && typeof event.data === 'object' ? event.data : {}) as Record<string, unknown>
      const no = (reason: string, extra: Partial<NotificationResult> = {}): NotificationResult => ({ confirmed: false, eventId, type, reason, ...extra })
      const lower = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : '')
      const ours = (reference: unknown) => {
        const ref = lower(reference)
        return /^0x[0-9a-f]{64}$/.test(ref) && (expect.reference ? ref === lower(expect.reference) : ref.startsWith(lower(expect.linkId)))
      }
      // An answer about the request (a bad intent, an unknown link) is a verdict; the API being unreachable is not.
      const asked = async <T>(work: () => Promise<T>): Promise<T | NotificationResult> => {
        try {
          return await work()
        } catch (err) {
          if (err instanceof P2FluxError && err.action === 'INVALID_REQUEST') return no(err.status)
          throw err
        }
      }

      /*
       * `payment.paid` for a payment link's payment on the link's OTHER network: a Base link with `tronRecipient` paid
       * on Tron, or a Tron link with a Base wallet paid on Base. These events name no intent (core b03749d
       * services/webhooks.ts, e209537 apps/api-tron/src/webhooks.ts), so there is nothing to verify the transaction
       * against. An invoice (`once`) is confirmed from the link's manage view instead: both APIs show there only its one
       * decided payment, final on either network. A reusable link's view lists the other network's payments without
       * saying whether they are final, so that is not proof: NEEDS_LINK_STATUS.
       */
      const linkLeg = async (tx: string): Promise<NotificationResult> => {
        const reference = lower(data.reference)
        if (!expect.linkId || lower(data.link_id) !== lower(expect.linkId) || !/^0x[0-9a-f]{64}$/.test(reference)) return no('NOT_YOUR_ORDER')
        const needs = (why: string) => no('NEEDS_LINK_STATUS', { detail: `${why} Answer 2xx and reconcile with paymentLinkStatus({ manage }); this event names no intent to verify.` })
        if (!expect.manage) return needs("A payment on the link's other network: pass the link's manage token as expect.manage.")
        const status = await asked(() => client.paymentLinkStatus({ manage: expect.manage! }))
        if ('confirmed' in status) return status
        if (lower(status.id) !== lower(expect.linkId)) return no('NOT_YOUR_ORDER')
        const eventNetwork: Network = data.network === 'tron' ? 'tron' : 'base'
        if (eventNetwork === status.network || status.kind !== 'once') return needs('Only an invoice link paid on its other network can be confirmed from the link view.')
        // Announced only once decided: not paid in the view yet is a moment's lag - thrown, so it comes again.
        if (status.paid !== true || !status.payment) throw new P2FluxError('PAYMENT_NOT_FOUND', 'RETRY_LATER', status.raw)
        const hash = (id: unknown) => (typeof id === 'string' ? `0x${bareTx(id).toLowerCase()}` : '')
        const payment = status.payment
        if (hash(payment.txHash) !== hash(tx) || lower(payment.reference) !== reference) return no('NOT_YOUR_ORDER')
        return {
          confirmed: true,
          eventId,
          type,
          dedupeKey: `${reference}:${hash(tx)}`,
          linkPayment: { ...payment, network: eventNetwork },
          ...(status.merchantRef ? { merchantRef: status.merchantRef } : {}),
          ...(status.merchantRefVerified !== undefined ? { merchantRefVerified: status.merchantRefVerified } : {}),
        }
      }

      if (type === 'payment.paid') {
        // A Tron payment names its transaction `tx_id`.
        const tx = data.tx_hash ?? data.tx_id
        if (typeof data.intent !== 'string' && typeof tx === 'string' && typeof data.link_id === 'string') return linkLeg(tx)
        if (typeof data.intent !== 'string' || typeof tx !== 'string') return no('MALFORMED')
        /* A Tron link's payment has a random reference: the link id is inside its intent (`link`). Read here (not
         * trusted) and trusted below only once the Tron API verified that intent, which checks the intent's MAC. */
        const intent = data.intent
        const tronLink = !expect.reference && tronToken(intent)
        const reference = lower(intentReference(intent))
        const mine = (ref: unknown) =>
          tronLink ? /^0x[0-9a-f]{64}$/.test(reference) && lower(ref) === reference && lower(tokenPayload(intent).link) === lower(expect.linkId) : ours(ref)
        // Read (not trusted) locally: an intent for another order is refused without spending an API call.
        if (!mine(data.reference) || !mine(reference)) return no('NOT_YOUR_ORDER')
        const verdict = await asked(() => client.verifyPayment(data.intent as string, tx))
        if ('confirmed' in verdict) return verdict
        if (!verdict.valid) {
          // Not final yet (still confirming, RPC trouble): throw, so the endpoint answers 5xx and it comes again.
          if (verdict.action === 'WAIT' || verdict.action === 'RETRY_LATER') throw new P2FluxError(verdict.code, verdict.action, verdict.raw)
          return no(verdict.code, { payment: verdict })
        }
        // The reference that counts is the API's, from the verdict - not the one in the notification.
        if (!mine(verdict.reference)) return no('NOT_YOUR_ORDER', { payment: verdict })
        return {
          confirmed: true,
          eventId,
          type,
          dedupeKey: `${lower(verdict.reference)}:${lower(verdict.txHash)}`,
          payment: verdict,
          ...(verdict.merchantRef ? { merchantRef: verdict.merchantRef } : {}),
          ...(verdict.merchantRefVerified !== undefined ? { merchantRefVerified: verdict.merchantRefVerified } : {}),
          ...(verdict.referenceSalt ? { referenceSalt: verdict.referenceSalt } : {}),
        }
      }

      if (type === 'subscription.charged' || type === 'subscription.updated' || type === 'subscription.held') {
        /* Only payment links' subscription events are answered here. A direct Tron subscription also announces
         * period 0 as `subscription.charged` (no link_id): nothing to confirm - use status() / charge(). */
        if (typeof data.link_id !== 'string') return no('UNKNOWN_EVENT')
        if (!expect.manage || !expect.linkId) throw new TypeError('subscription events need expect.linkId and expect.manage (the link\'s manage token)')
        if (lower(data.link_id) !== lower(expect.linkId)) return no('NOT_YOUR_ORDER')
        const period = data.period_index
        if (type === 'subscription.charged' && !(typeof period === 'number' && Number.isSafeInteger(period) && period >= 0)) return no('MALFORMED')
        const status = await asked(() => client.paymentLinkStatus({ manage: expect.manage! }))
        if ('confirmed' in status) return status
        if (lower(status.id) !== lower(expect.linkId)) return no('NOT_YOUR_ORDER')
        const subscriber = status.subscribers?.find((s) => lower(s.subscriptionId) === lower(data.subscription_id))
        if (!subscriber) return no('NOT_FOUND')
        if (type === 'subscription.updated') return { confirmed: true, eventId, type, subscriber }
        /* Tron: this period's renewal is on hold (`reason` NETWORK_FEE_HIGH, ...), nothing was sent. The subscriber is
         * the API's; the reason is the event's own word, a hint to show, never a reason to stop billing. */
        if (type === 'subscription.held') return { confirmed: true, eventId, type, subscriber, ...(typeof data.reason === 'string' ? { heldReason: data.reason } : {}) }
        /* Only the subscriber's latest collected period: an older one (or one skipped and never paid) is
         * not something to grant now - a newer charge event covers the subscription. */
        if (period !== subscriber.lastPeriod) return no((period as number) < subscriber.lastPeriod ? 'NOT_CURRENT' : 'NOT_CHARGED', { subscriber })
        return { confirmed: true, eventId, type, dedupeKey: `${lower(subscriber.subscriptionId)}:${subscriber.lastPeriod}`, subscriber }
      }

      /*
       * `payment.duplicate` (opt-in `notifyDuplicates`): another final payment of an order that is already paid. NEVER a
       * payment: never confirmed, nothing to fulfil. For an intent the API is asked again (recoverPayment) and the
       * duplicate is returned only when its answer lists that same transaction - money to refund by its refund
       * reference. A link's duplicate is a hint (its view has no duplicates list): reconcile with paymentLinkStatus.
       */
      if (type === 'payment.duplicate') {
        const tx = data.tx_hash ?? data.tx_id
        if (typeof data.intent === 'string' && typeof tx === 'string') {
          const intent = data.intent
          if (!ours(data.reference) || !ours(intentReference(intent))) return no('NOT_YOUR_ORDER')
          const recovered = await asked(() => client.recoverPayment(intent))
          if ('confirmed' in recovered) return recovered
          const duplicate = recovered.duplicates?.find((d) => sameTx(d.txId, tx))
          if (duplicate) return no('DUPLICATE_PAYMENT', { duplicate })
          // The other network could not be read just now: thrown, so the endpoint answers 5xx and it comes again.
          if (recovered.duplicatesIncomplete) throw new P2FluxError('RPC_ERROR', 'RETRY_LATER', recovered.raw)
          return no('NOT_FOUND')
        }
        if (typeof data.link_id === 'string' && typeof tx === 'string') {
          if (!expect.linkId || lower(data.link_id) !== lower(expect.linkId)) return no('NOT_YOUR_ORDER')
          return no('DUPLICATE_PAYMENT', { detail: 'A second payment through your link: never fulfil for it. Answer 2xx: it is money to refund (the event names its network, transaction and refund_reference); reconcile with paymentLinkStatus({ manage }).' })
        }
        return no('MALFORMED')
      }

      return no('UNKNOWN_EVENT')
    },
  }
  return client
}

export type P2Flux = ReturnType<typeof createP2Flux>
