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
export type ChargeStatus = 'CHARGED' | 'ALREADY_CHARGED' | 'CONFIRMING' | 'PAYMENT_CONFIRMING' | 'PAYMENT_NOT_FOUND' | 'PAYMENT_RECOVERY_INCONSISTENT' | 'RECOVERY_UNAVAILABLE' | 'REFUNDED' | 'REFUND_CONFIRMING' | 'REFUND_AMOUNT_INVALID' | 'REFUND_WRONG_MERCHANT' | 'REFUND_TRANSACTION_MISMATCH' | 'REFUND_ORIGINAL_PAYMENT_INVALID' | 'INVALID_REFUND_TOKEN' | 'REFUND_TOKEN_EXPIRED' | 'NOT_DUE' | 'INSUFFICIENT_BALANCE' | 'INSUFFICIENT_ALLOWANCE' | 'PERMISSION_REVOKED' | 'SUBSCRIPTION_EXPIRED' | 'INVALID_SUBSCRIPTION' | 'INVALID_REQUEST' | 'AMOUNT_OUT_OF_BOUNDS' | 'PERIOD_OUT_OF_BOUNDS' | 'RPC_ERROR' | 'RELAYER_ERROR' | 'TRANSACTION_REVERTED' | 'INTERNAL_ERROR' | 'NETWORK_ERROR' | 'RATE_LIMITED' | 'CONCURRENCY_LIMIT' | 'GAS_TOO_HIGH' | 'GAS_QUOTE_UNAVAILABLE' | 'GAS_FEE_TOO_HIGH' | 'RELAYER_TX_COST_TOO_HIGH' | 'RELAYER_BUDGET_EXCEEDED' | 'RELAYER_NOT_READY' | 'RPC_BUSY' | 'PAYMENT_TOKEN_GAS_UNSUPPORTED' | 'PAYMENT_TOKEN_GAS_UNAVAILABLE' | 'PAYMENT_TOKEN_GAS_QUOTE_EXPIRED' | 'PAYMENT_TOKEN_GAS_LIMIT_EXCEEDED' | 'INVALID_GAS_QUOTE' | 'INSUFFICIENT_PAYMENT_TOKEN_FOR_GAS' | 'SPONSORED_TRANSACTION_FAILED' | 'SPONSORED_PERMIT_FAILED' | 'SPONSORSHIP_CONFIRMING' | 'INVALID_INTENT' | 'INTENT_EXPIRED' | 'INVALID_REFERENCE' | 'INVALID_LINK' | 'LINK_EXPIRED' | 'LINK_UNAVAILABLE' | 'ALREADY_SUBSCRIBED' | 'PAYER_SANCTIONED' | 'RECIPIENT_SANCTIONED' | 'INVALID_SETUP_TOKEN' | 'SETUP_TOKEN_EXPIRED' | 'INVALID_CANCEL_TOKEN' | 'CANCEL_TOKEN_EXPIRED' | 'TERMS_MISMATCH' | 'PERMISSION_NOT_FOUND' | 'TRANSACTION_NOT_FOUND' | 'PAYMENT_ALREADY_PROCESSED' | 'SETTLED_ELSEWHERE' | 'AMOUNT_BELOW_FEES' | 'WRONG_SPENDER' | 'WRONG_TOKEN' | 'INVALID_EXTRA_DATA' | 'INVALID_SIGNATURE' | 'SIGNATURE_VALIDATION_TOO_EXPENSIVE' | 'UNSUPPORTED_SIGNATURE_FORMAT' | 'WEBHOOK_SIGNATURE_INVALID' | 'WEBHOOK_TOO_OLD' | 'NETWORK_FEE_HIGH' | 'NETWORK_FEE_ABOVE_SIGNED_MAX' | 'TOKEN_FEE_ENABLED' | 'PAYER_PERMISSIONS_CHANGED' | 'PAYER_PERMISSIONS_UNSUPPORTED' | 'REFUND_PAYER_UNSUPPORTED' | 'REFUND_RECORDED_ELSEWHERE' | 'EXCHANGE_NOT_SELLER' | 'TRON_NOT_CONFIGURED' | 'REFUND_IN_PROGRESS' | 'SETUP_ALREADY_USED' | 'PAYMENT_FEE_PENDING';
export type MerchantAction = 'SUCCESS' | 'WAIT' | 'RETRY_LATER' | 'CUSTOMER_ACTION_REQUIRED' | 'STOP_SUBSCRIPTION' | 'INVALID_REQUEST';
/** Which network, and so which P2Flux API, an answer is about: USDC on Base or USDT on Tron. */
export type Network = 'base' | 'tron';
export type ChargeResult = {
    status: ChargeStatus;
    /** True for CHARGED and ALREADY_CHARGED - both mean "this period is paid". */
    ok: boolean;
    /** True when the period was already collected by an earlier call. Retries are safe. */
    alreadyPaid: boolean;
    action: MerchantAction;
    /** Safe to try the identical call again later. Never true for terminal outcomes. */
    retryable: boolean;
    txHash?: string;
    amount?: string;
    subscriptionId?: string;
    periodIndex?: number;
    /** ISO timestamp: the earliest the next period can be charged. */
    nextPeriodAt?: string;
    /** The charge's own merchant_ref (`charge(ref, { merchantRef })`), else the subscription's, when the API echoes one. */
    merchantRef?: string;
    /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
    merchantRefVerified?: boolean;
    network?: Network;
    /** The network's own transaction id: Base the 0x hash, Tron the 64 hex digits without 0x (`txHash` is `0x` + it). */
    txId?: string;
    /** Tron renewals: what the charge settled (decimal USDT) and the period it paid for (ISO). */
    net?: string;
    fee?: string;
    fixedFee?: string;
    gasReimbursement?: string;
    periodStart?: string;
    periodEnd?: string;
    /** The API's reason for a refusal, e.g. DUPLICATE_SETUP_USE with PERMISSION_REVOKED (STOP_SUBSCRIPTION). */
    reason?: string;
    /** Tron: this subscription is a second one of the same setup (`duplicateOf` = the first): never renewed. */
    duplicateOf?: string;
    /** The raw API body, for logging or fields added after this SDK was written. */
    raw: Record<string, unknown>;
};
export type SubscriptionStatus = {
    active: boolean;
    revoked: boolean;
    expired: boolean;
    due: boolean;
    chargedThisPeriod: boolean;
    subscriptionId: string;
    periodIndex: number | null;
    periodStart: string | null;
    periodEnd: string | null;
    nextPeriodAt: string | null;
    allowanceUnlimited: boolean;
    /** Present when created with `merchantRef`. */
    merchantRef?: string;
    /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
    merchantRefVerified?: boolean;
    network?: Network;
    /** Tron: whether the payer's allowance and balance cover one renewal now (Tron has no unlimited flag: `allowanceUnlimited` is false). */
    allowanceOk?: boolean;
    balanceOk?: boolean;
    raw: Record<string, unknown>;
};
/** Calldata for the customer's own wallet to send. P2Flux cannot revoke wallet authority. */
export type PreparedTransaction = {
    chainId: number;
    to: string;
    data: string;
    description: string;
    payer?: string;
    /** `prepareAllowanceRevocation({ contractVersion: 2 })`: 2 and the RecurringV2 contract the allowance is removed from. */
    contractVersion?: 2;
    spender?: string;
    /** Tron: `to` is the recurring contract (base58), `data` the ABI call. */
    network?: Network;
};
/**
 * Another final payment of the same order - paid on both networks (a `tronRecipient` order), or twice. It is money
 * to refund, never a second sale: record it apart from sales, once (on `refundReference`), and never fulfil for it.
 */
export type PaymentDuplicate = {
    network: Network;
    /** Base: the 0x hash. Tron: the id without 0x (a coin change payment: its Base hash). */
    txId: string;
    /** What arrived (6 decimals) and its units. */
    amount: string;
    amountUnits: string;
    /** Unix seconds the payment was made. */
    at: number;
    /** Refund it by this alone: `prepareRefund({ intent, refundReference }, units)`. Absent for a coin change payment. */
    refundReference?: string;
    coinChange?: true;
    /** 0.17+ API: what P2Flux has recorded as refunded so far (units), and the state. `refunded` = nothing more is due. */
    refundedUnits?: string;
    refundState?: DuplicateRefundState;
};
export type DuplicateRefundState = 'not_refunded' | 'partially_refunded' | 'refunded';
/** A duplicate payment in a link's manage view (an invoice paid by a second wallet or on both networks). */
export type PaymentLinkDuplicate = PaymentLinkPayment & {
    /** False once its refund is recorded in full (0.17+ API); older APIs always say true. */
    refundNeeded: boolean;
    refundedUnits?: string;
    refundState?: DuplicateRefundState;
};
/**
 * An order that can be paid on both networks (`tronRecipient`): verify and recover answer its ONE payment (the
 * first final one, either network) with that payment's `refundReference`, and every other final payment in
 * `duplicates`. `duplicatesIncomplete`: the other network could not be read just now - ask again later (never a
 * guess). Absent for a Base-only order.
 */
export type OrderPayments = {
    refundReference?: string;
    duplicates?: PaymentDuplicate[];
    duplicatesIncomplete?: true;
};
/**
 * Tron, a payment not found yet: its real window. `not_started` - the buyer never opened the page (`startBy`: the
 * last moment one can be opened; no window time exists yet). `open` / `closed` with `expiresAt` (the real end,
 * extended after a partial payment), `watchUntil` (a late payment is still found until then) and `receivedUnits`
 * once something arrived. A late or partial payment stays discoverable: a closed window is not "never paid".
 */
export type PaymentWindow = {
    window?: 'not_started' | 'open' | 'closed';
    startBy?: number;
    expiresAt?: number;
    watchUntil?: number;
    receivedUnits?: string;
};
/**
 * Which settlement is being refunded: a one-time payment, or one period of a subscription.
 *
 * Identifiers only. The payer, the merchant, the token and the refundable maximum are all derived
 * from the chain by P2Flux - a caller cannot name any of them, which is what stops a refund call
 * from being a way to send money to an address of your choosing.
 */
export type RecoveredPayment = {
    /** True when a settling transaction exists on chain and was located. */
    found: boolean;
    /** The transaction that settled this intent. Present whenever `found`. */
    txHash?: string;
    /** True only once that transaction is settled to the required depth. */
    valid: boolean;
    /** `PAYMENT_CONFIRMING` while it is still settling, `PAYMENT_NOT_FOUND` when nothing has. */
    status?: ChargeStatus;
    action: MerchantAction;
    amount?: string;
    /** The block the answer was computed at. A not-found is only true as of this height. */
    asOfBlock?: string;
    /** Present when the intent was created with `merchantRef`; `referenceSalt` proves it (`checkMerchantRef`). */
    merchantRef?: string;
    /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
    merchantRefVerified?: boolean;
    referenceSalt?: string;
    network?: Network;
    txId?: string;
    /** Tron, not found: where the order stands - `none`, `waiting`, `underpaid` (wait for the rest), `late`, `possible` (yours to accept). */
    orderStatus?: string;
    raw: Record<string, unknown>;
} & OrderPayments & PaymentWindow;
/**
 * The settlement of one recurring period, recovered from the chain.
 *
 * `found: false` is ordinary rather than an error: there is no catch-up billing, so a period that
 * was never collected is a normal history, and a later period having been charged says nothing
 * about an earlier one. Like a recovered payment, a miss is a statement about one block height.
 */
export type RecoveredCharge = {
    found: boolean;
    subscriptionId?: string;
    periodIndex?: number;
    /** The transaction that charged this exact period. Present whenever `found`. */
    txHash?: string;
    blockNumber?: string;
    payer?: string;
    recipient?: string;
    netUnits?: string;
    feeUnits?: string;
    networkFeeUnits?: string;
    /** net + fee + networkFee: the amount the authorization signed for. Check it against your order. */
    amountUnits?: string;
    status?: ChargeStatus;
    action: MerchantAction;
    /** Only on a miss. The head this answer was computed at. */
    asOfBlock?: string;
    /** Present when the API echoes the charge's (or subscription's) merchant_ref. */
    merchantRef?: string;
    /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
    merchantRefVerified?: boolean;
    raw: Record<string, unknown>;
};
/** Where your own records say a charge was attempted. Narrows the search; never evidence. */
export type ChargeRecoveryHint = {
    attemptedAt?: number;
    block?: number;
};
/**
 * A session for restoring the token allowance one subscription needs.
 *
 * The narrowest token P2Flux issues: it cannot charge, cannot revoke and cannot refund. Open
 * `<checkout>/#/approve/<approveToken>`.
 */
export type AllowanceRestoreSession = {
    approveToken: string;
    expiresAt: number;
    payer: string;
    subscriptionId: string;
    raw: Record<string, unknown>;
};
/** What an allowance-restore session authorizes - for the browser holding it. */
export type AllowanceRestoreTerms = {
    gasPaymentMode?: GasPaymentMode;
    /** Present only when the repair is sponsored: what the customer pays for the transaction. */
    sponsorshipQuote?: NetworkFeeQuote;
    chainId: number;
    token: string;
    /** The recurring contract. Never a value the page was opened with. */
    spender: string;
    payer: string;
    subscriptionId: string;
    /** The signed amount plus the gas reimbursement the next charge may add. */
    requiredUnits: string;
    /** What to approve, in base units; null means unlimited. The setup's own mode, kept on repair. */
    approveUnits: string | null;
    expiresAt: number;
    raw: Record<string, unknown>;
};
export type RefundOriginal = {
    intent: string;
    txHash: string;
} | {
    subscription: string;
    txHash: string;
    periodIndex?: number;
} | {
    manage: string;
    txHash: string;
};
/**
 * One payment of an order named by its refund reference (`base:0x<hash>` or `tron:<id>`, from verify/recover's
 * `refundReference` or a `duplicates[]` entry) - the way to refund a dual order's Tron payment or any duplicate
 * without touching the order's own payment. Sent to the API of the intent: a Base intent's `tron:` payment is
 * prepared on the Base API with this client's `merchantToken` being the TRON wallet's token (server side only).
 * A Tron intent takes its own `tron:` references (sent as its `tx_id`).
 */
export type RefundByReference = {
    intent: string;
    refundReference: string;
};
/** `REFUND_IN_PROGRESS`: the payment's open refund, as the API names it. Show it; do not prepare another. */
export type OpenRefund = {
    /** REFUND_EXECUTING (a page is sending it, or the chain is still read), REFUND_CONFIRMING, REFUND_SENT_UNRECORDED (Base), REFUND_SENT_UNVERIFIED (Tron). */
    reason?: string;
    refundAmountUnits?: string;
    /** Unix seconds the open refund's token expires. */
    expiresAt?: number;
    /** A refund page reserved it: its transfer may already be sent. */
    reserved: boolean;
    /** Once expired: not released before this (unix seconds), and only if the chain shows nothing sent. */
    reconcileAfter?: number;
    /** Its transfer, when one was found (Base 0x hash; Tron id without 0x). */
    refundTxId?: string;
    raw: Record<string, unknown>;
};
/**
 * The open refund behind a `REFUND_IN_PROGRESS` error from `prepareRefund`, else null. A repeat of the SAME amount
 * answers the same refund token instead (no error); another amount gets this. Show it to the admin (amount, expiry,
 * whether a page reserved it) - never prepare a second refund around it.
 */
export declare function refundInProgress(err: unknown): OpenRefund | null;
export type RefundPreparation = {
    /**
     * Short-lived capability for the merchant's BROWSER, to be put in the checkout fragment.
     *
     * Do not store it. Reconciliation later uses `verifyRefund` with the original settlement, which
     * needs no token - keeping this one alive to work around its expiry would only add a secret at
     * rest without buying anything.
     */
    refundToken: string;
    chainId: number;
    token: string;
    /** The wallet that received the original payment. The only wallet that may send this refund. */
    merchant: string;
    /** The wallet that paid. The only possible recipient. */
    payer: string;
    /** The commercial amount of the original payment - the refundable maximum. */
    originalAmount: string;
    originalAmountUnits: string;
    refundAmount: string;
    refundAmountUnits: string;
    expiresAt: number;
    network?: Network;
    /**
     * Tron: the exact USDT transfer the merchant's wallet signs and sends (base58 addresses, units). Nothing
     * else refunds this payment. Then call `verifyRefund` with its transaction id.
     */
    transfer?: {
        from: string;
        contract: string;
        function: string;
        to: string;
        amountUnits: string;
    };
    /** Tron: what was refunded of this payment before this one. */
    refundedUnits?: string;
    /** Tron: the hosted refund page for this refund, when the API names one. */
    checkoutUrl?: string;
    /** Echoed for a refund prepared by a `tron:` refund reference. */
    refundReference?: string;
    raw: Record<string, unknown>;
};
export type RefundVerification = {
    /** True only once the refund transfer is settled to the configured depth. */
    refunded: boolean;
    /** True while the transfer exists but has not settled. Poll the SAME hash; never send another. */
    confirming: boolean;
    status: ChargeStatus;
    action: MerchantAction;
    txHash?: string;
    amount?: string;
    /** Present when the original payment was created with `merchantRef`. */
    merchantRef?: string;
    /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
    merchantRefVerified?: boolean;
    network?: Network;
    txId?: string;
    /** Tron: everything refunded of the payment so far, and whether that is all of it. */
    refundedUnits?: string;
    refundState?: 'refunded' | 'partially_refunded';
    /** When the API echoes the refund reference the refund was verified by. */
    refundReference?: string;
    raw: Record<string, unknown>;
};
/** Terms for a one-time payment: who gets paid, and how much USDC (decimal string, "12.50"). */
/**
 * How the buyer pays the chain's network fee.
 *
 * `native` is what has always happened: the buyer sends the transaction and pays gas in the chain's
 * own currency. `payment_token` lets a buyer who holds only the payment token pay - P2Flux sends the
 * transaction and the buyer reimburses the quoted network cost in that same token, plus a flat gas
 * service fee. Ask `capabilities()` before offering it; not every network and token supports it.
 */
export type GasPaymentMode = 'native' | 'payment_token';
/**
 * Which P2Flux contracts settle an order. Omit it (or 1) for the v1 contracts, unchanged. 2 uses the v2
 * contracts (fees from the on-chain fee registry), only where the API has them switched on - else
 * `INVALID_REQUEST` with `raw.reason` `CONTRACTS_V2_UNAVAILABLE`.
 */
export type ContractVersion = 1 | 2;
/** A fee change the v2 fee registry has scheduled (`effectiveAt` unix seconds). */
export type PendingFeeChange = {
    feeBps: number;
    fixedNetworkFeeUnits: string;
    partnerRate: boolean;
    effectiveAt: number;
};
/** How long a payment must sit on chain before it counts as paid: standard (~6 s), fast (<1 s), safe (~100 s). */
export type ConfirmationLevel = 'standard' | 'fast' | 'safe';
/** A link's fee mode: as a payment's, or `auto` (the buyer's wallet decides: ETH when it has some, else USDC) - the default for links the hosted page creates. */
export type LinkGasPaymentMode = GasPaymentMode | 'auto';
export type PaymentTerms = {
    recipient: string;
    amount: string;
    /**
     * Omit for `native`. Existing integrations keep their current behaviour and fees exactly. `auto` (with
     * `contractVersion: 2` only): the buyer pays gas in ETH when they have it, else in USDC.
     */
    gasPaymentMode?: GasPaymentMode | 'auto';
    /** Optional: 2 settles through the v2 contracts (see `ContractVersion`). Omit for v1. */
    contractVersion?: ContractVersion;
    /**
     * Optional webhook: a public https URL P2Flux POSTs a `payment.paid` event to once this payment is
     * verified on chain. Omit it and nothing changes. Answer it with `handleNotification`.
     */
    notifyUrl?: string;
    /**
     * Optional: where the hosted checkout sends the buyer after paying (https; http on the test network
     * only). The buyer arrives with `p2flux_reference`, `p2flux_tx` and `p2flux_status` (`paid` or
     * `confirming`) in the query. A convenience, never proof: confirm with `verifyPayment` or a webhook.
     */
    returnUrl?: string;
    /**
     * Optional, Base only: also offer the buyer "Pay privately with Hinkal" on the hosted checkout (paid
     * from the buyer's Hinkal private balance). Settlement and fees to you are unchanged; such a payment
     * cannot be refunded automatically (`refundable: false`). Native gas only.
     */
    privatePayment?: 'hinkal';
    /**
     * Optional: your own order or invoice number, echoed by verify, recover, webhooks and refunds.
     * ASCII letters, digits and `. _ : / # -`, 1-64 characters (no spaces, no `@`). Signed, not
     * encrypted: the buyer can read it, so never personal data. The on-chain reference then commits to
     * it (`referenceSalt`, `checkMerchantRef`). Needs an API with merchant_ref (older ones refuse it).
     */
    merchantRef?: string;
    /**
     * Optional: also let the buyer pay from an exchange (withdraw USDC on Base straight to `recipient`, the
     * price plus unique cents). The amount may have at most 2 decimals. Needs the recipient's opt-in
     * (`setExchangeSeller`) or a merchant token / partner key, else `EXCHANGE_NOT_ENABLED`. Confirm such a
     * payment with `exchangePaymentStatus`, not `verifyPayment` (there is no single transaction).
     */
    exchange?: boolean;
    /** With `exchange`: how much less than the exact amount still counts once the seller accepts it, 0-500 bps. */
    exchangeToleranceBps?: number;
    /**
     * Optional: how long the payment must sit on chain before it counts as paid. `standard` (default, about 6 s),
     * `fast` (under 1 s: quicker, but a rare network reorg in that second could still undo it - use it where a mistake
     * is cheap to reverse), `safe` (about 100 s: for high value). Signed into the payment; the buyer cannot change it.
     * Needs an API with confirmation levels (older ones refuse the field).
     */
    confirmation?: ConfirmationLevel;
    /**
     * Optional, a Base `recipient` only: the same merchant's Tron address (`T...`). The hosted checkout then lets
     * the buyer pay USDC on Base or USDT on Tron; it is one order, paid once, and verify names the network.
     * A Tron-only merchant passes its `T...` address as `recipient` instead (no Base wallet needed).
     */
    tronRecipient?: string;
    /**
     * Optional, with `notifyUrl` and `tronRecipient`: also send `payment.duplicate` when the order receives another final
     * payment besides its own (paid on both networks, or twice). `handleNotification` answers it as NOT a payment
     * (never `confirmed`): refund it by its `refundReference`. Omit it and no such event is ever sent.
     */
    notifyDuplicates?: boolean;
};
/** What one sponsored operation will cost the buyer, and how long the price stands. */
export type NetworkFeeQuote = {
    /** The price the buyer accepts and pays. Not a measurement of gas used. */
    quotedNetworkFeeUnits: string;
    /** The ceiling that price may not exceed. */
    maxNetworkFeeUnits: string;
    /**
     * The fixed network fee on a one-time payment, in base units. Zero outside one-time payments.
     *
     * MERCHANT-funded: it comes out of the amount, like the percentage fee, and is paid to the gas
     * treasury - the same arrangement a subscription has. It is not part of `buyerTotalUnits`; a
     * buyer is debited the price plus the quoted network fee and never a P2Flux fee on top.
     */
    fixedNetworkFeeUnits: string;
    /** Price plus fees plus the payment itself, for a one-time payment. */
    buyerTotalUnits?: string;
    quotedAt: number;
    expiresAt: number;
    /** Opaque; hand it back to `sponsorPayment` unchanged. */
    quote: string;
    raw: Record<string, unknown>;
};
/** Every unit of a settled payment, read from the chain. */
export type PaymentAccounting = {
    paymentUnits: string;
    paymentFeeUnits: string;
    networkFeeUnits: string;
    /** Merchant-funded, out of the amount. Not part of `buyerTotalUnits`. */
    fixedNetworkFeeUnits: string;
    merchantNetUnits: string;
    buyerTotalUnits: string;
    payer?: string;
    /**
     * `false` when the payment came through a privacy service (e.g. Hinkal): on chain the payer is that
     * service's contract, so P2Flux will not prepare a refund - return it to an address the buyer gives
     * you. Absent means refundable as usual (and on older API builds).
     */
    refundable?: false;
};
export type PaymentIntent = {
    /** Signed capability for this exact payment. Put it in the checkout link fragment: `#/pay/<intent>`. */
    intent: string;
    /** The on-chain payment reference (bytes32) the settlement will carry. */
    reference: string;
    amount: string;
    /** Unix seconds. Expiry stops a payment being STARTED; it never makes a settlement unverifiable. */
    expiresAt: number;
    /** What a checkout needs to call the splitter. Nothing secret. */
    pay: {
        chainId: number;
        splitter: string;
        token: string;
        recipient: string;
        amountUnits: string;
        reference: string;
    };
    /** Present when the payment was created with `notifyUrl`. */
    notifyUrl?: string;
    /** Present when the payment was created with `returnUrl`. */
    returnUrl?: string;
    /** Present when the payment offers "Pay privately with Hinkal". */
    privatePayment?: 'hinkal';
    /**
     * P2Flux's hosted payment page for this payment (pay.p2flux.com): send the buyer here. Absent from
     * older APIs. A self-hosted checkout builds its own address with `checkoutLink()` instead.
     */
    checkoutUrl?: string;
    /** Present when created with `merchantRef`, with the salt that proves `reference` commits to it (`checkMerchantRef`). */
    merchantRef?: string;
    /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
    merchantRefVerified?: boolean;
    referenceSalt?: string;
    /** Present (true) when the payment also allows paying from an exchange. */
    exchange?: boolean;
    exchangeToleranceBps?: number;
    /** 2 when created with `contractVersion: 2`. */
    contractVersion?: 2;
    /** The fee split in base units, when the API states it. v2 adds the registry rate and any scheduled change. */
    fees?: PaymentFees;
    network?: Network;
    /** Echoed when created with `tronRecipient`. */
    tronRecipient?: string;
    /** Present (true) when `notifyDuplicates` was accepted (with a webhook). */
    notifyDuplicates?: true;
    raw: Record<string, unknown>;
};
export type PaymentFees = {
    paymentFeeUnits: string;
    fixedNetworkFeeUnits: string;
    merchantNetUnits: string;
    /** v2 only. */
    feeBps?: number;
    partnerRate?: boolean;
    /** v2 only, when the registry has a change scheduled: the nearest one, and all of them. */
    pendingChange?: PendingFeeChange;
    pendingChanges?: PendingFeeChange[];
};
/** The authoritative terms a checkout should display, read back from an intent. */
export type ResolvedPayment = {
    recipient: string;
    amount: string;
    amountUnits: string;
    token: string;
    splitter: string;
    chainId: number;
    reference: string;
    expiresAt: number;
    /** How many confirmations a verify will wait for; null when the API leaves it to its default. */
    confirmationsRequired: number | null;
    /** `auto` only on a v2 payment created with it. */
    gasPaymentMode: GasPaymentMode | 'auto';
    /** 2 for a v2 payment. */
    contractVersion?: 2;
    /** Present only in `payment_token` mode: what the buyer will pay for the network, and until when. */
    networkFeeQuote?: NetworkFeeQuote;
    /** Present when the payment carries a return URL. */
    returnUrl?: string;
    /** Present when the payment offers "Pay privately with Hinkal". */
    privatePayment?: 'hinkal';
    /** Present when created with `merchantRef`. */
    merchantRef?: string;
    /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
    merchantRefVerified?: boolean;
    /** Present (true) when the payment also allows paying from an exchange. */
    exchange?: boolean;
    exchangeToleranceBps?: number;
    /** Present (true) once an exchange transfer was seen: show that state, never offer a wallet payment too. */
    exchangeStarted?: boolean;
    network?: Network;
    raw: Record<string, unknown>;
};
/** The result of asking P2Flux to settle a payment the buyer funded with a signature. */
export type SponsoredPaymentResult = {
    /** `SUBMITTED` once it is mined; `CONFIRMING` while its fate is still unknown - never re-send. */
    status: 'SUBMITTED' | 'CONFIRMING';
    txHash: string;
    reference: string;
    networkFeeUnits: string;
    fixedNetworkFeeUnits: string;
    buyerTotalUnits: string;
    /** What the transaction actually cost P2Flux, for reconciliation. The buyer paid the quote. */
    nativeGasSpentWei?: string;
    blockNumber?: string;
    raw: Record<string, unknown>;
};
/**
 * ECB euro reference rates (`rates()`): units of USD and GBP per 1 EUR, per calendar day. A day the ECB
 * did not publish carries the last published day's rates, named in `rateDate`.
 */
/**
 * An exchange payment as P2Flux records it (`startExchangePayment`, `exchangePaymentStatus`,
 * `acceptExchangePayment`). `paid` and `overpaid` are final; `late` waits for the seller's decision.
 */
export type ExchangePaymentStatus = 'none' | 'waiting' | 'confirming' | 'paid' | 'overpaid' | 'underpaid' | 'late' | 'expired';
export type ExchangePayment = {
    reference: string;
    status: ExchangePaymentStatus;
    chainId?: number;
    token?: string;
    /** The seller's own address: where the buyer sends. */
    recipient?: string;
    /** Exactly what must arrive: the price plus the unique cents. */
    amount?: string;
    amountUnits?: string;
    priceUnits?: string;
    toleranceBps?: number;
    /** End of the window, unix seconds. */
    expiresAt?: number;
    receivedUnits?: string;
    missingUnits?: string;
    extraUnits?: string;
    confirmationsRequired: number | null;
    txHashes: string[];
    /** Other amounts seen at the seller's address while the order was open. Never counted unless accepted. */
    possible: {
        amount: string;
        amountUnits: string;
        at: number;
    }[];
    /** End of the late watch, unix seconds. */
    watchUntil?: number;
    raw: Record<string, unknown>;
};
export type ExchangeOptInAction = 'enable' | 'disable';
export type ExchangeSeller = {
    wallet: string;
    exchangeEnabled: boolean;
    raw: Record<string, unknown>;
};
/** From `createMerchantToken()`: send `merchantToken` as `createP2Flux({ merchantToken })`. */
export type MerchantToken = {
    merchantToken: string;
    wallet: string;
    expiresAt: number;
    raw: Record<string, unknown>;
};
export type Rates = {
    source: 'ECB';
    base: 'EUR';
    /** Unix seconds: when P2Flux last downloaded the rates from the ECB. */
    fetchedAt: number;
    rates: Record<string, {
        USD: number;
        GBP: number;
        rateDate: string;
    }>;
};
/** What a deployment can actually do, per token and per operation. */
export type Capabilities = {
    chainId: number;
    network?: string;
    nativeCurrency?: string;
    supported: boolean;
    tokens: {
        address: string;
        symbol: string;
        decimals: number;
        gasPaymentModes: GasPaymentMode[];
        fixedNetworkFeeUnits: string;
        operations: Record<string, boolean>;
        /**
         * The contract that carries each sponsored operation, or null where it is not offered.
         *
         * A checkout holds an offer's fee recipient against this rather than against the offer itself:
         * the network's own declaration, from a different endpoint than the one that made the offer.
         */
        sponsorContracts: Record<string, string | null>;
        /** Revoking a recurring authorization is always the payer's own transaction. */
        zeroNativeRevoke: boolean;
    }[];
    /** The public keys webhooks are signed with (see `verifyWebhook`). Absent when the API sends no webhooks, and on older APIs. */
    webhookSigningKeys?: WebhookSigningKey[];
    raw: Record<string, unknown>;
};
/** One Ed25519 key P2Flux signs webhooks with: `publicKey` is the raw 32 bytes, base64url. */
export type WebhookSigningKey = {
    kid: string;
    alg: 'Ed25519';
    publicKey: string;
};
/** The answer of `handleSubscriptionCreated`. */
export type SubscriptionCreatedResult = {
    confirmed: boolean;
    eventId: string;
    type: string;
    reason?: string;
    /** The subscription id: act once per subscription, however often it is announced. */
    dedupeKey?: string;
    /** The reference `charge()` needs. Store it with your order. */
    subscription?: string;
    subscriptionId?: string;
    payer?: string;
    allowance?: 'ready' | 'confirming' | 'unconfirmed' | 'failed';
    allowanceReady?: boolean;
    merchantRef?: string;
    network?: Network;
    /**
     * Tron, reason DUPLICATE_SETUP_USE: this subscription is a SECOND one of your setup (its buyer paid a lapsed
     * registration anyway) - `duplicateOf` is the first. Never activate or extend anything for it, and never charge
     * it (the API refuses): refund its first payment by hand and flag it to the admin. `duplicate` (newer APIs) names
     * the original and duplicate transactions, `merchantReceived` and `refundTo`; also in `subscriptionBySetup(setup)`.
     */
    duplicateOf?: string;
    duplicate?: DuplicateSubscription;
};
export type VerifyWebhookOptions = {
    /** kid -> base64url public key. Default: the API's own, from `capabilities()`, fetched once and cached. */
    keys?: Record<string, string>;
    /** How far the signature's time may be from now, in seconds. Default 300. */
    toleranceSec?: number;
    /** Unix seconds, for tests. Default: the clock. */
    now?: number;
};
/**
 * A verification verdict - a real discriminated union, so `if (result.valid)` narrows.
 *
 * `valid: false` is a 200-level ANSWER, not an exception: `PAYMENT_CONFIRMING` while the
 * transaction settles (ask again in a few seconds), `TRANSACTION_REVERTED` / `TERMS_MISMATCH` /
 * `WRONG_TOKEN` and friends when the transaction does not pay this intent. Only a broken request
 * or the API being unreachable throws.
 */
export type PaymentVerification = ({
    valid: true;
    txHash: string;
    reference?: string;
    amount?: string;
    blockNumber?: string;
    blockHash?: string;
    /**
     * Sealed proof of this CONFIRMED verdict, valid ~10 minutes. Present it on a repeat verify of
     * the same intent + hash and the API answers without re-reading the chain. Store it only as a
     * short-lived optimization - never as the payment record.
     */
    settlementReceipt?: string;
    /**
     * Every unit of this payment, read off the chain. Present on a sponsored settlement, where a
     * merchant reconciles what it funded against what the buyer paid; absent on older API builds.
     */
    accounting?: PaymentAccounting;
    gasPaymentMode?: GasPaymentMode;
    /**
     * Sanctions screening of the wallet that paid (and the one that signed) against the U.S. OFAC
     * list: `sanctioned` - the payment stays valid, but P2Flux will not prepare a refund to that
     * wallet; `unknown` - no list was loaded at that moment. Absent on older API builds.
     */
    screening?: 'clear' | 'sanctioned' | 'unknown';
    /** Present when the intent was created with `merchantRef`; `referenceSalt` proves it (`checkMerchantRef`). */
    merchantRef?: string;
    /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
    merchantRefVerified?: boolean;
    referenceSalt?: string;
    /** The network that received the payment (a dual merchant's Base order can be paid on Tron). */
    network?: Network;
    /** The network's own transaction id (Tron: without 0x; `txHash` is then `0x` + it). */
    txId?: string;
    /** Tron: `paid` or `overpaid`; every transaction that paid it, what arrived, from whom and when. */
    status?: string;
    txIds?: string[];
    paid?: string;
    payer?: string;
    paidAt?: number;
    late?: boolean;
    raw: Record<string, unknown>;
} & OrderPayments) | ({
    valid: false;
    code: ChargeStatus;
    /** Local guidance for the code: WAIT means poll the same hash, INVALID_REQUEST means stop. */
    action: MerchantAction;
    /** Extra detail where the API gives one, e.g. `UNRELATED_SETTLEMENT_SAME_REFERENCE` with `INVALID_REFERENCE`. */
    reason?: string;
    network?: Network;
    /** Tron, with PAYMENT_NOT_FOUND: where the order stands (`none`, `waiting`, `underpaid`, `late`, `possible`...). */
    status?: string;
    /** PAYMENT_ALREADY_PROCESSED of a dual order's other payment (Tron answers): that payment's own refund reference. */
    refundReference?: string;
    raw: Record<string, unknown>;
} & PaymentWindow);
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
export type AllowanceMode = 'unlimited' | 'until_end' | {
    periods: number;
};
export type SubscriptionTerms = {
    recipient: string;
    amount: string;
    period: number;
    end?: number;
    /** Standing allowance the checkout asks for. Omit for unlimited. */
    allowance?: AllowanceMode;
    /** Your own order/invoice number (`MERCHANT_REF`: ASCII letters, digits and `. _ : / # -`, 1-64; signed, not encrypted - the buyer can read it, so never personal data). Needs an API with merchant_ref. */
    merchantRef?: string;
    /**
     * Optional webhook (public https): the moment the buyer signs, P2Flux POSTs a signed `subscription.created` event
     * there with the subscription reference - from any device. USE IT: the checkout window's own message reaches your
     * page only when the buyer finishes in the window your page opened, not in a phone wallet's browser. Answer it with
     * `handleSubscriptionCreated`. Refused (429) when your daily webhook budget is used up. API from 2026-11-21.
     */
    notifyUrl?: string;
    /**
     * Optional: a checkout running alone shows "Back to <your host>" after signing, with `p2flux_subscription` (the
     * public id) and `p2flux_status` (`authorized` | `approval_needed` | `expired`). It proves nothing: act on the webhook.
     */
    returnUrl?: string;
    /** Optional: 2 uses RecurringV2 (renewal fee from the fee registry, at least 1 USDC per period). Omit for v1. */
    contractVersion?: ContractVersion;
    /**
     * Optional, with a `0x` recipient (P2F-DUAL-SUB-001, where the API has it on): your USDT wallet on Tron as well. ONE setup
     * and ONE Subscribe button: the buyer's wallet in the hosted checkout decides - an EVM wallet subscribes in USDC on Base,
     * TronLink alone in USDT on Tron, at the same price; renewals stay on that network. Refused when the Tron side would
     * refuse these terms (`raw.reason` TRON_SIDE_REFUSED: at least 1 USDT, its period limits) - send it again without it for
     * a Base-only setup. A Tron signup's first period is paid at signup: never charge period 0 of a `network: 'tron'`
     * subscription. Pass the same wallet as `tronRecipient` to `handleSubscriptionCreated`.
     */
    tronRecipient?: string;
};
export type SubscriptionSetup = {
    /** Signed setup token. Put it in the checkout link fragment: `#/subscribe/<setup_token>`. */
    setupToken: string;
    /** Unix seconds - the window the customer has to authorize. */
    expiresAt: number;
    chainId: number;
    /** The recurring contract the customer will authorize. Read from the API, never hard-coded. */
    contract: string;
    amount: string;
    /** Ties a returned capability back to THIS checkout - compare before attaching it to an order. */
    salt: string;
    /** Unix seconds until which the hosted checkout lets this setup be signed (about 15 minutes). Create a new setup for every attempt. */
    checkoutValidUntil?: number;
    /** Echoed when the API accepted them. */
    notifyUrl?: string;
    returnUrl?: string;
    /** Present when created with `merchantRef`. */
    merchantRef?: string;
    /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
    merchantRefVerified?: boolean;
    /** v2 only: 2, the registry's renewal fee, and any fee change it has scheduled. */
    contractVersion?: 2;
    feeBps?: number;
    pendingChange?: PendingFeeChange;
    pendingChanges?: PendingFeeChange[];
    /** P2F-DUAL-SUB-001: the Tron wallet of a dual setup, as the API stored it. */
    tronRecipient?: string;
    network?: Network;
    raw: Record<string, unknown>;
};
/** The authoritative terms plus the exact EIP-712 payload the customer's wallet signs. */
export type ResolvedSubscription = {
    recipient: string;
    amount: string;
    amountUnits: string;
    period: number;
    start: number;
    end: number;
    token: string;
    chainId: number;
    contract: string;
    salt: string;
    maxGasReimbursement: string;
    feeBps: number;
    networkFee: string;
    networkFeeUnits: string;
    networkFeeEstimate: string | null;
    expiresAt: number;
    typedData: Record<string, unknown>;
    /** 2 for a RecurringV2 setup (its `typedData` domain is "P2FluxRecurring" version "2"). */
    contractVersion?: 2;
    /** Only when resolved in `payment_token` mode: what the customer signs instead of approving. */
    sponsorship?: SubscriptionSponsorship;
    /** Present when created with `merchantRef`. */
    merchantRef?: string;
    /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
    merchantRefVerified?: boolean;
    /** Tron: `contract` is the spender to approve (base58); `start` and `typedData` only when resolved with a payer. */
    network?: Network;
    /** Tron: this setup already made a subscription (`state` 'activated'): nothing to sign or pay - SETUP_ALREADY_USED. A new subscription needs a new setup. */
    used?: {
        subscriptionId: string;
        state: string;
    };
    raw: Record<string, unknown>;
};
/** Period 0 of a direct Tron subscription (paid by the buyer at signup): never charge it again. */
export type SetupFirstCharge = {
    txId: string;
    /** `0x` + txId. */
    txHash: string;
    amount?: string;
    net?: string;
    fee?: string;
    fixedFee?: string;
    gasReimbursement?: string;
};
/**
 * Tron: the evidence for refunding a duplicate subscription by hand (P2Flux moves nothing; charges of it are refused).
 * `evidence: 'incomplete'`: found paid on chain only - a null field is not known here: look the payer's period-0
 * transfer up in the merchant wallet's history.
 */
export type DuplicateSubscription = {
    originalSubscriptionId: string;
    /** The original's period-0 transaction (Tron id). */
    originalTxId: string | null;
    /** This duplicate's own period-0 transaction (Tron id): the payment to refund. */
    duplicateTxId: string | null;
    /** What the merchant actually received for it (net, after P2Flux's fee). */
    merchantReceived: string | null;
    /** The wallet to send the refund to (the duplicate's payer). */
    refundTo: string;
    charges: 'blocked';
    evidence: 'complete' | 'incomplete';
};
/** One subscription a direct Tron setup made (`subscriptionBySetup`). */
export type SetupSubscription = {
    subscriptionId: string;
    state: 'pending' | 'active' | 'ended';
    /** Only with a merchant token (or partner key). */
    payer?: string;
    start?: number;
    nextChargeAt?: number;
    firstCharge?: SetupFirstCharge | null;
    /** A second subscription of the same setup: refund it, never activate or renew it. */
    duplicateOf?: string;
    /** With `duplicateOf`: the original and duplicate transactions, what you received, whom to refund. */
    duplicate?: DuplicateSubscription;
};
/** `subscriptionBySetup`: the outcome of a direct Tron setup. Never the capability. */
export type SubscriptionBySetup = {
    network: 'tron';
    /** Period 0 paid AND confirmed. Mark the signup paid only when true and `duplicateOf` is absent. */
    subscribed: boolean;
    /** `none`: a live setup nobody signed yet; `unknown`: expired and no records left (see retention). */
    state: 'none' | 'pending' | 'active' | 'ended' | 'unknown';
    subscriptionId?: string;
    payer?: string;
    start?: number;
    nextChargeAt?: number;
    firstCharge?: SetupFirstCharge | null;
    duplicateOf?: string;
    duplicate?: DuplicateSubscription;
    duplicates?: SetupSubscription[];
    merchantRef?: string;
    merchantRefVerified?: boolean;
    /** Unix seconds the setup token expired or expires. */
    setupExpiresAt: number;
    raw: Record<string, unknown>;
};
export type FinalizedSubscription = {
    /**
     * The charge capability (`p2s2.`). The ONE thing your system stores per subscription -
     * encrypted at rest, never in a URL or a log. Everything else is reconstructed from the chain.
     */
    subscription: string;
    subscriptionId: string;
    amount: string;
    period: number;
    end?: number;
    /**
     * Only when a sponsorship was sent. The subscription exists whatever this says: the capability is
     * minted from a signature that costs nothing, and an allowance that did not get set is repairable
     * from the restore flow. `ALREADY_SETTLED` is a repeat of a request that already worked.
     */
    sponsorship?: {
        status: 'SETTLED' | 'SPONSORSHIP_CONFIRMING' | 'ALREADY_SETTLED' | 'FAILED';
        txHash?: string;
        code?: string;
        raw: Record<string, unknown>;
    };
    raw: Record<string, unknown>;
};
export type CancellationSession = {
    /** Short-lived token safe to hand to the customer's BROWSER: `#/cancel/<cancel_token>`. */
    cancelToken: string;
    expiresAt: number;
    subscriptionId: string;
    payer: string;
    raw: Record<string, unknown>;
};
/** A refund token read back by the browser holding it - what a cancel/refund page displays. */
export type ResolvedRefund = {
    chainId: number;
    token: string;
    merchant: string;
    payer: string;
    amount: string;
    amountUnits: string;
    expiresAt: number;
    network?: Network;
    raw: Record<string, unknown>;
};
export declare class P2FluxError extends Error {
    readonly status: ChargeStatus;
    readonly action: MerchantAction;
    readonly raw: Record<string, unknown>;
    constructor(status: ChargeStatus, action: MerchantAction, raw?: Record<string, unknown>);
}
/** Payment links: an invoice paid once, a fixed price paid many times, or a subscription P2Flux collects. */
export type PaymentLinkKind = 'once' | 'reusable' | 'subscription';
export type PaymentLinkTerms = {
    kind: PaymentLinkKind;
    recipient: string;
    /** Decimal USDC, e.g. "10.00". */
    amount: string;
    /** Optional note for the buyer, up to 60 characters, no web or mail addresses. */
    label?: string;
    /** Unix seconds. Default 7 days for an invoice, a year otherwise. */
    expiresAt?: number;
    /** One-time kinds: `payment_token` - the buyer pays the network fee in USDC (no ETH needed); `auto` - ETH when the wallet has some, else USDC (needs an API with auto links); omit for `native`. Fixed for the link's life. */
    gasPaymentMode?: LinkGasPaymentMode;
    /** Subscriptions: seconds between charges, at least one day; the amount at least 1 USDC. */
    period?: number;
    /** Subscriptions: number of charges; omit for until cancelled. */
    periods?: number;
    /** Subscriptions: days without a payment after which a subscriber is paused (1..90, default 7). */
    suspendAfterDays?: number;
    /**
     * Optional webhook for every payment through the link: `payment.paid` (one-time kinds) or
     * `subscription.charged` / `subscription.updated`. Answer it with `handleNotification`.
     */
    notifyUrl?: string;
    /** Optional: where the hosted checkout sends the buyer after paying, as for a payment (subscriptions: `p2flux_subscription` instead of `p2flux_reference`). */
    returnUrl?: string;
    /** `once` and `reusable` links (not subscriptions), Base only: also offer "Pay privately with Hinkal" (see `PaymentTerms.privatePayment`). */
    privatePayment?: 'hinkal';
    /** Your own order/invoice number (`MERCHANT_REF`: ASCII letters, digits and `. _ : / # -`, 1-64; signed, not encrypted - the buyer can read it, so never personal data). Needs an API with merchant_ref. */
    merchantRef?: string;
    /** `once` and `reusable` links: as `PaymentTerms.confirmation`. Not for subscriptions (renewals always wait for the safe block). */
    confirmation?: ConfirmationLevel;
    /**
     * As `PaymentTerms.tronRecipient`: a Base link that also takes USDT on Tron. A `T...` `recipient` makes a Tron-only link.
     * On a `subscription` link it changes nothing unless `dual` (or `single`) is set too.
     */
    tronRecipient?: string;
    /**
     * P2F-DUAL-SUB-001 (where the API has dual subscriptions on): a `subscription` link with `tronRecipient` on which the
     * buyer's wallet picks USDC on Base or USDT on Tron, renewals staying there; this link's `manage` token lists, stops and
     * collects its Tron subscribers too (`network: 'tron'` in `raw`). Opt-in: without it a subscription link's
     * `tronRecipient` is signed in and unused, as before. "Collect now" for a Tron subscriber answers the Tron API's collect
     * answer and refuses `merchantRef`; the link status is refused (RPC_ERROR, reason TRON_SIDE_UNAVAILABLE) while the Tron
     * side cannot be read.
     */
    dual?: boolean;
    /** As `PaymentTerms.notifyDuplicates`, for every payment through the link (with `notifyUrl` and a second wallet). */
    notifyDuplicates?: boolean;
    /**
     * A dual subscription link (`tronRecipient`; implies `dual`) for ONE subscriber in total - a billing panel's own service:
     * the network is locked right before the buyer signs, the first wallet whose signature is accepted takes the link for
     * good; any other wallet or network is then refused.
     */
    single?: boolean;
};
/** A link's terms, as the API states them. */
export type PaymentLinkTermsView = {
    kind: PaymentLinkKind;
    id: string;
    chainId: number;
    recipient: string;
    amount: string;
    amountUnits: string;
    label?: string;
    returnUrl?: string;
    createdAt: number;
    expiresAt: number;
    /** One-time kinds. */
    gasPaymentMode?: LinkGasPaymentMode;
    /** One-time kinds: the confirmation level the link was created with (APIs with confirmation levels). */
    confirmation?: ConfirmationLevel;
    /** `once` / `reusable` links that offer "Pay privately with Hinkal". */
    privatePayment?: 'hinkal';
    /** Subscriptions. */
    period?: number;
    periods?: number;
    suspendAfterDays?: number;
    /** Present when created with `merchantRef`. */
    merchantRef?: string;
    /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
    merchantRefVerified?: boolean;
    network?: Network;
    tronRecipient?: string;
};
export type PaymentLink = PaymentLinkTermsView & {
    /** The public link token. Send `checkoutLink('link', link)` to buyers. */
    link: string;
    /** The private manage token. Your overview: `checkoutLink('links', manage)`. Keep it private. */
    manage: string;
    /** Present when the link was created with `notifyUrl`. */
    notifyUrl?: string;
    /** P2Flux's hosted payment page for this link. Absent from older APIs; self-hosted: `checkoutLink()`. */
    checkoutUrl?: string;
    /** Present (true) when `notifyDuplicates` was accepted (with a webhook). */
    notifyDuplicates?: true;
    raw: Record<string, unknown>;
};
/** What `handleNotification` concluded about one webhook. Fulfil only when `confirmed`. */
export type NotificationResult = {
    confirmed: boolean;
    /** The event's own id, as sent. Informational only: anyone can make one up - deduplicate on `dedupeKey`. */
    eventId: string;
    /**
     * When confirmed: what to fulfil idempotently on, built from the verified answer - `reference:txHash`
     * for a payment, `subscriptionId:lastPeriod` for a charge. Absent for `subscription.updated`: apply
     * `subscriber.state`.
     */
    dedupeKey?: string;
    type: 'payment.paid' | 'payment.duplicate' | 'subscription.charged' | 'subscription.updated' | 'subscription.held' | string;
    /** Why it is not confirmed: a verify code (e.g. TERMS_MISMATCH), NOT_YOUR_ORDER, NOT_FOUND, NOT_CURRENT, NOT_CHARGED, NEEDS_LINK_STATUS, DUPLICATE_PAYMENT, MALFORMED, UNKNOWN_EVENT. */
    reason?: string;
    /** payment.paid: the API's own verdict. */
    payment?: PaymentVerification;
    /** payment.paid confirmed, created with `merchantRef`: from the verdict (never from the event body). */
    merchantRef?: string;
    /** With merchantRef on an API that sends it: true only when the creator proved control of the receiving wallet (merchant token or partner key). Anyone can create a payment to any wallet with any merchantRef. */
    merchantRefVerified?: boolean;
    referenceSalt?: string;
    /** subscription.*: the subscriber as the manage view shows it now. */
    subscriber?: PaymentLinkSubscriber;
    /** payment.paid of a link paid on its other network (no intent in the event): the payment as the link's manage view shows it. */
    linkPayment?: PaymentLinkPayment;
    /** subscription.held (Tron): why this period's renewal waits, e.g. NETWORK_FEE_HIGH. Informational: keep billing. */
    heldReason?: string;
    /** NEEDS_LINK_STATUS, DUPLICATE_PAYMENT of a link: what to do instead. */
    detail?: string;
    /**
     * `payment.duplicate` (reason DUPLICATE_PAYMENT, never confirmed): the duplicate as the API's recover answer lists
     * it. Record it once (on `refundReference`) as "duplicate payment - refund due", apart from sales; never fulfil.
     */
    duplicate?: PaymentDuplicate;
};
/** One webhook event's delivery record (`webhookDeliveries`). */
export type WebhookDelivery = {
    id: string;
    type: string;
    createdAt: number;
    /** `status` 0 means no HTTP answer (timeout, refused connection). */
    attempts: {
        at: number;
        status: number;
        durationMs: number;
    }[];
    /** Unix seconds of the next try; null when finished. */
    nextAt: number | null;
    outcome: string;
};
export type WebhookDeliveries = {
    events: WebhookDelivery[];
    raw: Record<string, unknown>;
};
export type PaymentLinkPayment = {
    txHash: string;
    /** "0" (or empty) when the payment has no Base block, e.g. a Tron payment: order by `timestamp`, never by this. */
    blockNumber: string;
    reference: string;
    amountUnits: string;
    payer?: string;
    timestamp?: number;
    /** Manage view: `false` when paid through a privacy service (not refundable to `payer`). */
    refundable?: false;
    /** Manage view: `sanctioned`, or `unknown` for a privacy-service payment (not screened). */
    screening?: 'sanctioned' | 'unknown';
    /** Set when the API names it: a dual link lists the payments of both networks. Tron ids without 0x. */
    network?: Network;
    txId?: string;
    /** A payment on the link's other network: listed only once final there (`true`). Never counted before. */
    final?: true;
};
export type PaymentLinkSubscriber = {
    subscriptionId: string;
    payer: string;
    state: 'active' | 'stopped' | 'suspended' | 'ended';
    startedAt: number;
    /** The last period collected (counting from 0). */
    lastPeriod: number;
    /** Periods collected so far (0.10+ API; absent from older ones). */
    paidCount?: number;
    lastTx?: string;
    nextAttemptAt?: number;
    lastCode?: string;
    /** A dual subscription link's subscriber: the network it subscribed on (P2F-DUAL-SUB-001). Absent on other links. */
    network?: Network;
};
export type PaymentLinkStatus = PaymentLinkTermsView & {
    state: 'open' | 'expired';
    /** Manage view only: the public link, to share again. */
    link?: string;
    /** Invoices: why a payment found on chain is not counted yet (e.g. PAYMENT_CONFIRMING). */
    code?: string;
    /** Reusable links: no later payment is possible. */
    final?: boolean;
    /** Reusable links: more than 5,000 payments; the list stops there. */
    truncated?: boolean;
    /** Invoices: paid or not. */
    paid?: boolean;
    payment?: PaymentLinkPayment;
    /** Reusable links, with the manage token: payments read from the chain so far. */
    payments?: PaymentLinkPayment[];
    /** Manage view of an invoice paid more than once: the payments to refund (never a sale). */
    duplicates?: PaymentLinkDuplicate[];
    /** Everything up to the chain's safe block has been read; ask again for more when false. */
    complete?: boolean;
    subscribers?: PaymentLinkSubscriber[];
    raw: Record<string, unknown>;
};
export type P2FluxOptions = {
    apiUrl: string;
    /**
     * Milliseconds before a request is abandoned as NETWORK_ERROR. Default 60 s: a charge waits for
     * on-chain confirmation, which on a busy public RPC can take tens of seconds. Abandoning it early
     * is safe but noisy - the payment may still land, and the next call returns ALREADY_CHARGED.
     */
    timeoutMs?: number;
    /** Injectable for tests; defaults to global fetch. */
    fetch?: typeof fetch;
    /**
     * Where buyers open the checkout, for `checkoutLink()`. Defaults to P2Flux's hosted checkout for
     * the API you use (`api.p2flux.com` -> `https://pay.p2flux.com`, `api-test.p2flux.com` ->
     * `https://pay-test.p2flux.com`). Set it to your own address when you host the checkout yourself,
     * for example `https://pay.yourcompany.com` or `https://yourcompany.com/pay`.
     */
    checkoutUrl?: string;
    /**
     * A token from `createMerchantToken()`, sent as the `p2flux-merchant-token` header. Requests paying
     * the token's wallet are then rate limited per wallet (higher) instead of per IP. Capacity only.
     */
    merchantToken?: string;
    /** For confirmed partners: `<kid>.<secret>`, sent as the `p2flux-partner-key` header. */
    partnerKey?: string;
    /**
     * The Tron API, for Tron tokens (`p2t...`), Tron links and `T...` addresses. Default `<apiUrl>/tron` for
     * `https://api.p2flux.com` and `https://api-test.p2flux.com`; any other apiUrl needs it set, or Tron calls
     * fail with TRON_NOT_CONFIGURED. Base calls never use it.
     */
    tronApiUrl?: string;
};
/** The pages of the checkout a link can open. */
/** `link` opens a payment link for a buyer; `links` is the merchant's private overview of one. */
export type CheckoutPage = 'pay' | 'subscribe' | 'cancel' | 'refund' | 'approve' | 'link' | 'links';
/**
 * The two messages a customer with no native currency signs to set their allowance, and the price
 * of the transaction that carries them. Both are complete EIP-712 payloads - pass them to the
 * wallet as they are, and add the standard's own `EIP712Domain` type.
 */
export type SubscriptionSponsorship = {
    quote: NetworkFeeQuote;
    allowancePermit: Record<string, unknown>;
    networkFeeAuthorization: Record<string, unknown>;
};
/**
 * One webhook event, the same shape from both APIs: the event's data plus `type`, `network` (default base)
 * and `txId` (Tron `tx_id`, Base `tx_hash`). Pure - it checks nothing: run `verifyWebhook` first.
 */
export declare function normalizeWebhookEvent(event: Record<string, unknown>): Record<string, unknown> & {
    type: string;
    network: Network;
    txId?: string;
    eventId?: string;
    createdAt?: number;
};
/**
 * The exact text a Tron receiving wallet signs (TronLink `signMessageV2`) for `createMerchantToken()` with a
 * `T...` wallet: `merchantTokenMessage`'s, with the base58 address as is (it is case-sensitive) and the Tron
 * chain id (`capabilities({ network: 'tron' }).chainId`). `apiUrl` is the Tron API's address.
 */
export declare function tronMerchantTokenMessage(chainId: number, wallet: string, issuedAt: number, apiUrl: string): string;
/** The rule the API applies to a merchant_ref. */
export declare const MERCHANT_REF: RegExp;
/**
 * The exact text a receiving wallet signs with `personal_sign` for `createMerchantToken()`. `chainId` is
 * the API's network (`capabilities().chainId`); `issuedAt` unix seconds, at most 5 minutes old when sent;
 * `apiUrl` the API you send it to (the same `apiUrl` as `createP2Flux`) - its origin is in the text, so
 * the signature is good at that deployment only.
 */
export declare function merchantTokenMessage(chainId: number, wallet: string, issuedAt: number, apiUrl: string): string;
/**
 * The exact text a receiving wallet signs (`personal_sign`) for `setExchangeSeller()`: turns "Pay from an
 * exchange" on or off. `issuedAt` unix seconds, at most 5 minutes old and newer than the last one accepted.
 */
export declare function exchangeOptInMessage(chainId: number, wallet: string, action: ExchangeOptInAction, issuedAt: number, apiUrl: string): string;
/**
 * Does this on-chain `reference` commit to your `merchantRef`? True exactly when
 * `reference == keccak256("p2flux.merchant_ref.v1" || salt || merchantRef)`, computed here with no
 * call to P2Flux - so you, or an auditor you hand the salt to, can prove the payment on chain was
 * CREATED WITH that merchantRef. Not who created it: anyone can create a payment to any wallet with any
 * merchantRef. Ownership comes from your own records (the intent or reference you stored for the order)
 * or `merchantRefVerified` (the creator proved control of the receiving wallet). `salt` is the
 * `referenceSalt` the payment came back with. Malformed input is false.
 */
export declare function checkMerchantRef(reference: string, salt: string, merchantRef: string): boolean;
export declare function createP2Flux(options: P2FluxOptions): {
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
    verifyWebhook(rawBody: string | Uint8Array, header: string, options?: VerifyWebhookOptions): Promise<Record<string, unknown>>;
    /**
     * The address that opens a checkout page for a token the API issued: `pay` for a payment intent,
     * `subscribe` for a setup token, `cancel`, `refund` and `approve` for theirs. The token goes in
     * the fragment, which browsers never send to a server or put in a Referer header.
     *
     * Uses `checkoutUrl`, or P2Flux's hosted checkout for the API you use; throws when neither is
     * known (an API address of your own needs an explicit `checkoutUrl`).
     */
    checkoutLink(page: CheckoutPage, token: string): string;
    /**
     * Create a signed one-time payment intent.
     *
     * The intent is a capability for exactly this recipient and amount - nothing else can settle
     * against it. Hand it to the buyer as a checkout link fragment (`#/pay/<intent>`); the fragment
     * never reaches a server log or a Referer header. Store the intent with your order: verify,
     * recovery and refunds all start from it.
     */
    createPayment(terms: PaymentTerms): Promise<PaymentIntent>;
    /**
     * The authoritative terms for a checkout to display, read back from the intent itself.
     * `sponsored: true` (v2 `auto` payments only, buyer without ETH) also prices the sponsored payment.
     */
    resolvePayment(intent: string, options?: {
        sponsored?: boolean;
    }): Promise<ResolvedPayment>;
    /**
     * The buyer chose to pay from an exchange: the exact amount (price plus unique cents), the seller's
     * address and the window. Asking again returns the same order. Only for a payment made with `exchange`.
     */
    startExchangePayment(intent: string): Promise<ExchangePayment>;
    /**
     * Where an exchange payment stands, from P2Flux's record (no chain read). The way to confirm an
     * exchange webhook (`data.exchange` true): fulfil on `paid` or `overpaid` only.
     */
    exchangePaymentStatus(intent: string): Promise<ExchangePayment>;
    /**
     * Seller only (`merchantToken` for the receiving wallet; a partner key is refused): count a possible payment
     * (from `payment.possible`), or a late one, for this order. Refused once the order is paid.
     */
    acceptExchangePayment(args: {
        intent: string;
        txHash: string;
        logIndex: number;
    }): Promise<ExchangePayment>;
    /**
     * Turn "Pay from an exchange" on or off for a receiving wallet: sign `exchangeOptInMessage(...)` with
     * it, or omit `signature` / `issuedAt` when this client carries a `merchantToken` for that wallet.
     */
    setExchangeSeller(args: {
        wallet: string;
        action: ExchangeOptInAction;
        issuedAt?: number;
        signature?: string;
    }): Promise<ExchangeSeller>;
    /** Whether "Pay from an exchange" is on for a wallet. Public, no chain read. */
    exchangeSellerStatus(wallet: string): Promise<ExchangeSeller>;
    /**
     * Settle a payment whose buyer holds no native currency.
     *
     * The buyer signs the token authorization the checkout showed them; this hands that signature to
     * P2Flux, which sends the transaction and takes the quoted network fee out of the same
     * authorization. `CONFIRMING` means it is in flight - ask `verifyPayment` about the hash rather
     * than calling this again, because the buyer's authorization may already be spent.
     */
    sponsorPayment(args: {
        intent: string;
        quote: string;
        payer: string;
        signature: string;
    }): Promise<SponsoredPaymentResult>;
    /**
     * Carry a customer's signed allowance change onto the chain.
     *
     * `allowanceUnits: '0'` removes the allowance, which stops collection - it does NOT revoke the
     * recurring authorization, which only the payer's own transaction can do. Report the two
     * separately to customers.
     */
    submitAllowanceRestore(args: {
        approveToken: string;
        quote: string;
        permitSignature: string;
        networkFeeSignature: string;
        allowanceUnits?: string;
        permitNonce?: string;
    }): Promise<Record<string, unknown>>;
    /**
     * ECB daily euro reference rates for USD and GBP, `from`..`to` (YYYY-MM-DD, at most 366 days), from
     * P2Flux's own copy. For statements in EUR or GBP; USDC counts as USD 1:1.
     */
    rates(range: {
        from: string;
        to: string;
    }): Promise<Rates>;
    /**
     * Prove your receiving wallet once for higher limits: sign `merchantTokenMessage(chainId, wallet,
     * issuedAt, apiUrl)` with that wallet (`personal_sign`; a Safe works too), then pass the token back as
     * `createP2Flux({ merchantToken })`. Valid 30 days; it moves no money and opens no data.
     */
    createMerchantToken(input: {
        wallet: string;
        signature: string;
        issuedAt: number;
    }): Promise<MerchantToken>;
    /**
     * What this deployment supports, before you offer a buyer anything.
     *
     * Read it once at start-up rather than per checkout: it changes only when the deployment does.
     */
    capabilities(options?: {
        network?: Network;
    }): Promise<Capabilities>;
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
    verifyPayment(intent: string, txHash: string, settlementReceipt?: string): Promise<PaymentVerification>;
    /**
     * Create subscription terms and a signed setup token.
     *
     * `period` is seconds - on-chain periods are seconds, however your plans phrase it. Hand the
     * token to the customer as `#/subscribe/<setup_token>`; their wallet authorizes, and the
     * finalize step turns their signature into the `p2s2.` charge capability your renewal job uses.
     * Keep the returned `salt`: it is how you prove a returned capability came from THIS checkout.
     */
    createSubscription(terms: SubscriptionTerms): Promise<SubscriptionSetup>;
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
    handleSubscriptionCreated(rawBody: string, signature: string, expect: {
        salt: string;
        recipient?: string; /** A dual setup's Tron wallet (createSubscription `tronRecipient`): a Tron signup is checked against it. */
        tronRecipient?: string;
        amountUnits?: string;
        period?: number;
    } & VerifyWebhookOptions): Promise<SubscriptionCreatedResult>;
    /**
     * The authoritative terms plus the exact EIP-712 payload the customer's wallet must sign.
     *
     * `gasPaymentMode: 'payment_token'` with a `payer` is for a customer holding no native currency:
     * instead of sending an approval they sign one, and this prices the transaction P2Flux will send
     * for them. Both fields or neither - the price is for one specific wallet's allowance, which is
     * why the mode is asked for here rather than when the subscription was created.
     */
    resolveSubscription(setupToken: string, options?: {
        gasPaymentMode?: GasPaymentMode;
        payer?: string;
    }): Promise<ResolvedSubscription>;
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
    finalizeSubscription(setupToken: string, payer: string, signature: string, sponsorship?: {
        quote: string;
        permitSignature: string;
        networkFeeSignature: string;
        permitNonce?: string;
    }): Promise<FinalizedSubscription>;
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
    charge(subscriptionRef: string, options?: {
        merchantRef?: string;
    }): Promise<ChargeResult>;
    /**
     * Tron: the merchant's own look at a subscription its buyer registered through its setup - `pending` until
     * the buyer paid period 0, then `active` with `subscription`, the capability `charge()` renews with. For a
     * buyer who closed the tab before your page heard of it. Needs a merchant token for the receiving wallet
     * (or a partner key). Base has no such call: its capability comes from the checkout or the webhook.
     */
    subscriptionRegistered(input: {
        subscriptionId: string;
        network: "tron";
    }): Promise<{
        network: Network;
        subscriptionId: string;
        state: "pending" | "active";
        subscription?: string;
        nextChargeAt?: number;
        merchantRef?: string;
        /** A second subscription of the same setup (the first's id): never activate or renew it - `charge()` is refused (STOP_SUBSCRIPTION). */
        duplicateOf?: string;
        /** With `duplicateOf`: the evidence for the manual refund. */
        duplicate?: DuplicateSubscription;
        raw: Record<string, unknown>;
    }>;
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
    subscriptionBySetup(setup: string): Promise<SubscriptionBySetup>;
    /**
     * Tron: send the setup's `subscription.created` again - the SAME event (same id, same subscription, same
     * capability), also after its retries ran out; never a new subscription. Needs this client's merchant token for
     * the receiving wallet (or a partner key). Refused: EXCHANGE_NOT_SELLER (reason MERCHANT_TOKEN_REQUIRED),
     * PERMISSION_NOT_FOUND (reason NOT_SUBSCRIBED: nothing paid and confirmed yet), INVALID_REQUEST (reason
     * NO_NOTIFY_URL), RATE_LIMITED (3 an hour per subscription). Answer it with `handleSubscriptionCreated`.
     * Dual setup: its Tron token or the Base setup token (`p2setup2.`) - the event of the setup's Tron subscription.
     */
    redeliverSubscriptionCreated(setup: string): Promise<{
        network: "tron";
        subscriptionId: string;
        eventId: string;
        queued: boolean;
        raw: Record<string, unknown>;
    }>;
    /**
     * The Tron API itself, for what this client does not wrap: `post(path, body)` answers the body or throws
     * P2FluxError as every other call does. Checkout internals (GasFree, push fee, energy) are not wrapped on purpose.
     */
    tron: {
        post: (path: string, body?: Record<string, unknown>) => Promise<Record<string, unknown>>;
    };
    /**
     * Create a payment link - nothing is stored. Send `checkoutLink('link', link.link)` to buyers
     * (e-mail, chat, QR); keep `link.manage` for yourself.
     */
    createPaymentLink(terms: PaymentLinkTerms): Promise<PaymentLink>;
    /**
     * What a buyer's checkout does with a link: an intent (one-time kinds) or a setup token
     * (subscriptions). Only needed for a checkout of your own; the P2Flux checkout calls it itself.
     */
    openPaymentLink(link: string, payer?: string): Promise<Record<string, unknown>>;
    /**
     * For a checkout of your own: join a subscription link with the capability the buyer just signed
     * (finalizeSubscription). P2Flux charges the first period at once and keeps the subscription only
     * when that charge landed or is on its way. Same answers as `charge()`, never throws.
     */
    subscribePaymentLink(link: string, subscriptionRef: string): Promise<ChargeResult & {
        collectedBy?: "p2flux" | "merchant";
    }>;
    /** What a link has collected. With `{ manage }`: who paid, every payment, every subscriber. */
    paymentLinkStatus(token: {
        link: string;
    } | {
        manage: string;
    }): Promise<PaymentLinkStatus>;
    /** "Collect now" for one subscriber of your subscription link. Same answers as `charge()`. */
    collectPaymentLink(manage: string, subscriptionId: string): Promise<ChargeResult>;
    /** Stop collecting one subscriber (reversible with `collectPaymentLink`). Only the buyer can revoke on chain. */
    stopPaymentLink(manage: string, subscriptionId: string): Promise<{
        subscriptionId: string;
        state: string;
    }>;
    /** Current state, read straight from the chain. Use it to reconcile after downtime. */
    status(subscriptionRef: string): Promise<SubscriptionStatus>;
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
    recoverPayment(intent: string): Promise<RecoveredPayment>;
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
    recoverCharge(subscriptionRef: string, periodIndex: number, hint?: ChargeRecoveryHint): Promise<RecoveredCharge>;
    /**
     * A session for restoring the token allowance one subscription needs.
     *
     * `INSUFFICIENT_ALLOWANCE` is not a dead subscription: the authorization the customer signed is
     * intact and you can still collect. What ran short is the ERC-20 allowance, and the fix is one
     * `approve()` from the customer's own wallet - no new signature, no new subscription. Hand them
     * `<checkout>/#/approve/<approveToken>`, wait for `p2flux.allowance.restored`, then charge the
     * SAME subscription again.
     */
    createAllowanceRestoreSession(subscriptionRef: string): Promise<AllowanceRestoreSession>;
    /**
     * Read an allowance-restore session back: what to approve, and who must approve it.
     *
     * Browser-side, like the other resolve calls. The transaction is the customer's own standard
     * ERC-20 `approve()`, and the spender comes from here rather than from anything the page was
     * opened with.
     */
    resolveAllowanceRestore(approveToken: string, gasPaymentMode?: GasPaymentMode): Promise<AllowanceRestoreTerms>;
    /**
     * A short-lived cancel token safe to hand to the customer's BROWSER (`#/cancel/<cancel_token>`).
     *
     * The `p2s2.` capability must never reach the customer's browser - it can charge them. This
     * token can only read the subscription and prepare its cancellation, and it expires on its own.
     */
    createCancellationSession(subscriptionRef: string): Promise<CancellationSession>;
    /** Calldata that cancels this one subscription. Only the customer's wallet can send it. */
    prepareSubscriptionCancellation(subscriptionRef: string): Promise<PreparedTransaction>;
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
    prepareRefund(original: RefundOriginal | RefundByReference, amountUnits: string): Promise<RefundPreparation>;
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
    verifyRefund(original: RefundOriginal | RefundByReference, amountUnits: string, refundTxHash: string): Promise<RefundVerification>;
    /** What a refund token authorizes, read back by the page that holds it. */
    resolveRefund(refundToken: string): Promise<ResolvedRefund>;
    /**
     * What P2Flux did with the webhooks of one payment (`{ intent }`) or one payment link
     * (`{ manage }`): every event, every attempt's time, HTTP status (0 = no answer) and duration,
     * and when the next try is due. Kept 7 days; no bodies, no URLs.
     */
    webhookDeliveries(token: {
        intent: string;
    } | {
        manage: string;
    }): Promise<WebhookDeliveries>;
    /**
     * "Retry now" for one webhook event that is still pending (see `webhookDeliveries`): P2Flux
     * sends it at once instead of at its next scheduled try. At most 3 times per event per hour.
     */
    redeliverWebhook(token: {
        intent: string;
    } | {
        manage: string;
    }, eventId: string): Promise<Record<string, unknown>>;
    /**
     * Calldata that removes the token allowance entirely - stops every P2Flux subscription.
     * `contractVersion: 2` removes the allowance given to RecurringV2 instead (v2 subscriptions).
     */
    prepareAllowanceRevocation(options?: {
        contractVersion?: ContractVersion;
    }): Promise<PreparedTransaction>;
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
    handleNotification(notification: string | Record<string, unknown>, expect: {
        reference?: string;
        linkId?: string;
        manage?: string;
        signature?: string;
    } & Omit<VerifyWebhookOptions, "now">): Promise<NotificationResult>;
};
export type P2Flux = ReturnType<typeof createP2Flux>;
