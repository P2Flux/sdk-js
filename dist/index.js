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
import { keccak256 } from './keccak.js';
/**
 * The open refund behind a `REFUND_IN_PROGRESS` error from `prepareRefund`, else null. A repeat of the SAME amount
 * answers the same refund token instead (no error); another amount gets this. Show it to the admin (amount, expiry,
 * whether a page reserved it) - never prepare a second refund around it.
 */
export function refundInProgress(err) {
    if (!(err instanceof P2FluxError) || err.status !== 'REFUND_IN_PROGRESS')
        return null;
    const r = err.raw;
    const tx = r.refund_tx_id ?? r.refund_tx_hash;
    return {
        ...(typeof r.reason === 'string' ? { reason: r.reason } : {}),
        ...(typeof r.refund_amount_units === 'string' ? { refundAmountUnits: r.refund_amount_units } : {}),
        ...(typeof r.expires_at === 'number' ? { expiresAt: r.expires_at } : {}),
        reserved: r.reserved === true,
        ...(typeof r.reconcile_after === 'number' ? { reconcileAfter: r.reconcile_after } : {}),
        ...(typeof tx === 'string' ? { refundTxId: tx } : {}),
        raw: r,
    };
}
/** Wire shape: `txHash` is `tx_hash`, `refundReference` is `refund_reference`; the settlement key stays whatever the caller passed. */
const refundBody = (original) => {
    const { txHash, periodIndex, refundReference, ...rest } = original;
    return {
        ...rest,
        ...(txHash === undefined ? {} : { tx_hash: txHash }),
        ...(refundReference === undefined ? {} : { refund_reference: refundReference }),
        ...(periodIndex === undefined ? {} : { period_index: periodIndex }),
    };
};
/** A Tron payment's refund: its own intent or the link's manage token, and the payment's `tx_id` (no 0x). */
const tronOriginal = (original) => {
    const o = original;
    // Tron refunds name the payment (intent) or the link (manage); a renewal's capability is not one.
    if (tronToken(o.subscription))
        throw new P2FluxError('INVALID_REQUEST', 'INVALID_REQUEST', { error: 'INVALID_REQUEST', reason: 'BASE_ONLY_OPTION', options: ['subscription'], detail: 'not available on Tron: subscription (refund a Tron payment by its intent, or a link payment by its manage token)' });
    const tron = tronToken(o.intent ?? o.manage);
    /* The Tron API names a payment by its tx_id: a `tron:` reference is exactly that. A `base:` one (a Tron order's
     * Base payment) has no Tron route: refused here, nothing sent. */
    if (tron && o.refundReference !== undefined && !(typeof o.refundReference === 'string' && /^tron:[0-9a-f]{64}$/.test(o.refundReference))) {
        throw new P2FluxError('INVALID_REQUEST', 'INVALID_REQUEST', { error: 'INVALID_REQUEST', reason: 'BASE_ONLY_OPTION', options: ['refundReference'], detail: 'not available on Tron: a refund reference other than tron:<id> (a Base payment is refunded through the Base API)' });
    }
    return tron;
};
const tronRefundBody = (original) => {
    const o = original;
    return {
        ...(o.intent === undefined ? {} : { intent: o.intent }),
        ...(o.manage === undefined ? {} : { manage: o.manage }),
        tx_id: o.refundReference === undefined ? bareTx(o.txHash ?? '') : o.refundReference.slice('tron:'.length),
    };
};
/** The `duplicate` evidence block of a Tron answer or event; undefined when absent. */
const duplicateOf = (d) => {
    if (!d || typeof d !== 'object')
        return undefined;
    const x = d;
    const opt = (v) => (typeof v === 'string' ? v : null);
    return {
        originalSubscriptionId: x.original_subscription_id,
        originalTxId: opt(x.original_tx_id),
        duplicateTxId: opt(x.duplicate_tx_id),
        merchantReceived: opt(x.merchant_received),
        refundTo: x.refund_to,
        charges: 'blocked',
        evidence: x.evidence === 'complete' ? 'complete' : 'incomplete',
    };
};
/** The by-setup fields of one subscription; nothing when absent. */
const setupSubscriptionOf = (b) => {
    const f = b.first_charge;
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
                        txId: f.tx_id,
                        txHash: (f.tx_hash ?? `0x${f.tx_id}`),
                        ...(typeof f.amount === 'string' ? { amount: f.amount } : {}),
                        ...(typeof f.net === 'string' ? { net: f.net } : {}),
                        ...(typeof f.fee === 'string' ? { fee: f.fee } : {}),
                        ...(typeof f.fixed_fee === 'string' ? { fixedFee: f.fixed_fee } : {}),
                        ...(typeof f.gas_reimbursement === 'string' ? { gasReimbursement: f.gas_reimbursement } : {}),
                    },
                }
                : {}),
        ...(typeof b.duplicate_of === 'string' ? { duplicateOf: b.duplicate_of } : {}),
        ...(duplicateOf(b.duplicate) ? { duplicate: duplicateOf(b.duplicate) } : {}),
    };
};
export class P2FluxError extends Error {
    status;
    action;
    raw;
    constructor(status, action, raw = {}) {
        super(status);
        this.status = status;
        this.action = action;
        this.raw = raw;
        this.name = 'P2FluxError';
    }
}
const ACTIONS = {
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
};
const linkTerms = (b) => ({
    kind: b.kind,
    id: b.id,
    chainId: b.chain_id,
    recipient: b.recipient,
    amount: b.amount,
    amountUnits: b.amount_units,
    ...(b.label ? { label: b.label } : {}),
    ...(b.return_url ? { returnUrl: b.return_url } : {}),
    createdAt: b.created_at,
    expiresAt: b.expires_at,
    ...(b.gas_payment_mode ? { gasPaymentMode: b.gas_payment_mode } : {}),
    ...(b.confirmation ? { confirmation: b.confirmation } : {}),
    ...(b.private_payment === 'hinkal' ? { privatePayment: 'hinkal' } : {}),
    ...(b.period ? { period: b.period } : {}),
    ...(b.periods ? { periods: b.periods } : {}),
    ...(b.suspend_after_days ? { suspendAfterDays: b.suspend_after_days } : {}),
    ...refEcho(b),
    network: networkOf(b, TRON_CHAINS.has(b.chain_id)),
    ...(typeof b.tron_recipient === 'string' ? { tronRecipient: b.tron_recipient } : {}),
});
/* A Tron payment names `tx_id`, `paid_units` and `paid_at` where a Base one has `tx_hash`, `amount_units` and `timestamp`. */
const linkPayment = (p) => ({
    txHash: (p.tx_hash ?? (typeof p.tx_id === 'string' ? `0x${p.tx_id}` : undefined)),
    blockNumber: p.block_number,
    reference: p.reference,
    amountUnits: (p.amount_units ?? p.paid_units),
    ...(p.payer ? { payer: p.payer } : {}),
    ...(p.timestamp ?? p.paid_at ? { timestamp: (p.timestamp ?? p.paid_at) } : {}),
    ...(p.network === 'tron' || p.network === 'base' ? { network: p.network } : {}),
    // A dual link lists its Base payments with `tx_id` = the 0x hash: keep it (only a Tron id is bare).
    // A Base link's Tron payment names only the 0x `tx_hash` (live Nile run 16 Dec 2026): its Tron id without 0x.
    ...(typeof p.tx_id === 'string' ? { txId: p.network === 'base' ? p.tx_id : bareTx(p.tx_id) } : p.network === 'tron' && typeof p.tx_hash === 'string' ? { txId: bareTx(p.tx_hash) } : {}),
    ...(p.refundable === false ? { refundable: false } : {}),
    ...(p.screening === 'sanctioned' || p.screening === 'unknown' ? { screening: p.screening } : {}),
    ...(p.final === true ? { final: true } : {}),
});
const HOSTED_CHECKOUT = {
    'api.p2flux.com': 'https://pay.p2flux.com',
    'api-test.p2flux.com': 'https://pay-test.p2flux.com',
};
const CHECKOUT_PAGES = new Set(['pay', 'subscribe', 'cancel', 'refund', 'approve', 'link', 'links']);
/**
 * The checkout's base address: the one given, else the hosted one for a known API, else null.
 *
 * Only ever called from checkoutLink(), never at construction: an optional setting with a typo must
 * not stop a merchant's client from creating, verifying or charging payments. It fails the one call
 * that needs it, with the reason.
 */
const checkoutBase = (apiUrl, checkoutUrl) => {
    if (checkoutUrl === undefined || checkoutUrl.trim() === '') {
        let host = '';
        try {
            host = new URL(apiUrl).host.toLowerCase();
        }
        catch {
            /* not a URL: no hosted default */
        }
        return Object.hasOwn(HOSTED_CHECKOUT, host) ? HOSTED_CHECKOUT[host] : null;
    }
    let url;
    try {
        url = new URL(checkoutUrl.trim());
    }
    catch {
        throw new TypeError(`checkoutUrl is not a URL: ${checkoutUrl}`);
    }
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (!(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
        throw new TypeError('checkoutUrl must be https (http only for localhost)');
    }
    if (url.username || url.password || url.search || url.hash) {
        throw new TypeError('checkoutUrl must not carry credentials, a query or a fragment');
    }
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
};
/**
 * The accounting block, in the SDK's camelCase.
 *
 * Declared as a type since 0.7.0 and, until this was caught, never actually produced - so the
 * figures the fee correction is about reached callers only through `raw`. Mapped here, and asserted
 * field by field in the core's wire-parity suite.
 */
const paymentAccounting = (raw) => ({
    paymentUnits: raw.payment_units,
    paymentFeeUnits: raw.payment_fee_units,
    networkFeeUnits: raw.network_fee_units,
    fixedNetworkFeeUnits: raw.fixed_network_fee_units,
    merchantNetUnits: raw.merchant_net_units,
    buyerTotalUnits: raw.buyer_total_units,
    ...(raw.payer === undefined ? {} : { payer: raw.payer }),
    ...(raw.refundable === false ? { refundable: false } : {}),
});
/** The wire shape of a quote, in the SDK's camelCase. */
const networkFeeQuote = (raw) => ({
    quotedNetworkFeeUnits: raw.quoted_network_fee_units,
    maxNetworkFeeUnits: raw.max_network_fee_units,
    fixedNetworkFeeUnits: raw.fixed_network_fee_units,
    buyerTotalUnits: raw.buyer_total_units,
    quotedAt: raw.quoted_at,
    expiresAt: raw.expires_at,
    quote: raw.quote,
    raw,
});
/** The JSON inside a P2Flux token (`<prefix>.<kid>.<payload>.<mac>`), read without checking its signature (the API checks that). */
function tokenPayload(token) {
    try {
        const part = token.split('.')[2] ?? '';
        const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
        const json = typeof atob === 'function' ? atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)) : '';
        const payload = JSON.parse(json);
        return payload && typeof payload === 'object' ? payload : {};
    }
    catch {
        return {};
    }
}
/** The reference inside a P2Flux intent token, read without checking its signature (the API checks that). */
function intentReference(intent) {
    const reference = tokenPayload(intent).reference;
    return typeof reference === 'string' ? reference : '';
}
/** A Tron address as the Tron API takes it: base58, starting with T. */
const TRON_ADDRESS = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
/** Tron mainnet and Nile. A payment link carries its chain id; every other one is Base. */
const TRON_CHAINS = new Set([728126428, 3448148188]);
/** The P2Flux APIs whose Tron API is at `<apiUrl>/tron`. */
const TRON_DEFAULT = new Set(['https://api.p2flux.com', 'https://api-test.p2flux.com']);
/**
 * Does this token belong to the Tron API? Its own tokens all start `p2t` (p2t1/p2t2 intents, p2tsetup1,
 * p2ts1, p2trefund1); a payment link (`p2l1`/`p2lm1`, one format on both) by the chain id inside it.
 */
const tronToken = (token) => typeof token === 'string' &&
    (token.startsWith('p2t') || ((token.startsWith('p2l1.') || token.startsWith('p2lm1.')) && TRON_CHAINS.has(tokenPayload(token).c)));
/** by-setup / redeliver: the Tron API also takes the merchant's Base setup token of a dual setup (it answers for its Tron side). */
const tronSetupOrDual = (token) => tronToken(token) || (typeof token === 'string' && token.startsWith('p2setup2.'));
/** Tron transaction ids travel without 0x (the Tron API refuses it); the Base-shaped `txHash` carries it. */
const bareTx = (id) => id.replace(/^0x/i, '');
/** The network an answer is about: the API's own word when it gives one, else the API that answered. */
const networkOf = (body, tron) => body.network === 'tron' || body.network === 'base' ? body.network : tron ? 'tron' : 'base';
/** `txId` from an answer: Tron's `tx_id`, else Base's `tx_hash` (without 0x when it names a Tron transaction). */
const txIdOf = (body, network, hashKey = 'tx_hash', idKey = 'tx_id') => {
    const id = body[idKey] ?? body[hashKey];
    return typeof id === 'string' ? { txId: network === 'tron' ? bareTx(id) : id } : {};
};
/** `refunded_units` / `refund_state` of a duplicate (0.17+ API); nothing when absent or unknown. */
const refundStateOf = (d) => ({
    ...(typeof d.refunded_units === 'string' ? { refundedUnits: d.refunded_units } : {}),
    ...(d.refund_state === 'not_refunded' || d.refund_state === 'partially_refunded' || d.refund_state === 'refunded' ? { refundState: d.refund_state } : {}),
});
/** `refund_reference`, `duplicates`, `duplicates_incomplete` of a dual order's verify/recover answer; nothing when absent. */
const orderPayments = (b) => ({
    ...(typeof b.refund_reference === 'string' ? { refundReference: b.refund_reference } : {}),
    ...(Array.isArray(b.duplicates)
        ? {
            duplicates: b.duplicates.map((d) => ({
                network: d.network === 'tron' ? 'tron' : 'base',
                txId: d.tx_id,
                amount: d.amount,
                amountUnits: d.amount_units,
                at: d.at,
                ...(typeof d.refund_reference === 'string' ? { refundReference: d.refund_reference } : {}),
                ...(d.coin_change === true ? { coinChange: true } : {}),
                ...refundStateOf(d),
            })),
        }
        : {}),
    ...(b.duplicates_incomplete === true ? { duplicatesIncomplete: true } : {}),
});
/** A Tron not-found answer's window (`window`, `start_by`, `expires_at`, `watch_until`, `received_units`); nothing when absent. */
const paymentWindow = (b) => ({
    ...(b.window === 'not_started' || b.window === 'open' || b.window === 'closed' ? { window: b.window } : {}),
    ...(typeof b.start_by === 'number' ? { startBy: b.start_by } : {}),
    ...(typeof b.expires_at === 'number' ? { expiresAt: b.expires_at } : {}),
    ...(typeof b.watch_until === 'number' ? { watchUntil: b.watch_until } : {}),
    ...(typeof b.received_units === 'string' ? { receivedUnits: b.received_units } : {}),
});
/** Same transaction? Base `0x` hashes and Tron ids compared without 0x, case-insensitively. */
const sameTx = (a, b) => typeof a === 'string' && typeof b === 'string' && /^[0-9a-f]{64}$/.test(bareTx(a).toLowerCase()) && bareTx(a).toLowerCase() === bareTx(b).toLowerCase();
/**
 * One webhook event, the same shape from both APIs: the event's data plus `type`, `network` (default base)
 * and `txId` (Tron `tx_id`, Base `tx_hash`). Pure - it checks nothing: run `verifyWebhook` first.
 */
export function normalizeWebhookEvent(event) {
    const data = (event?.data && typeof event.data === 'object' ? event.data : {});
    const network = networkOf(data, false);
    return {
        ...data,
        type: typeof event?.type === 'string' ? event.type : '',
        network,
        ...txIdOf(data, network),
        // The event's own id and time, named apart from the data's keys: deduplicate deliveries on eventId.
        ...(typeof event?.id === 'string' ? { eventId: event.id } : {}),
        ...(typeof event?.created_at === 'number' ? { createdAt: event.created_at } : {}),
    };
}
/**
 * The exact text a Tron receiving wallet signs (TronLink `signMessageV2`) for `createMerchantToken()` with a
 * `T...` wallet: `merchantTokenMessage`'s, with the base58 address as is (it is case-sensitive) and the Tron
 * chain id (`capabilities({ network: 'tron' }).chainId`). `apiUrl` is the Tron API's address.
 */
export function tronMerchantTokenMessage(chainId, wallet, issuedAt, apiUrl) {
    return [
        'P2Flux merchant token',
        '',
        'This signature only raises your P2Flux API limits. It moves no funds and approves nothing.',
        '',
        `Wallet: ${wallet}`,
        `API: ${new URL(apiUrl).origin}`,
        `Chain ID: ${chainId}`,
        `Issued at: ${issuedAt}`,
    ].join('\n');
}
/** `merchant_ref` / `merchant_ref_verified` from an answer, in camelCase; nothing when absent. */
const refEcho = (b) => ({
    ...(typeof b.merchant_ref === 'string' && b.merchant_ref ? { merchantRef: b.merchant_ref } : {}),
    ...(typeof b.merchant_ref_verified === 'boolean' ? { merchantRefVerified: b.merchant_ref_verified } : {}),
});
/** `merchant_ref` / `merchant_ref_verified` / `reference_salt` from an answer, in camelCase; nothing when absent. */
const merchantRefOf = (b) => ({
    ...refEcho(b),
    ...(typeof b.reference_salt === 'string' ? { referenceSalt: b.reference_salt } : {}),
});
/** The rule the API applies to a merchant_ref. */
export const MERCHANT_REF = /^[A-Za-z0-9._:\/#-]{1,64}$/;
/**
 * The exact text a receiving wallet signs with `personal_sign` for `createMerchantToken()`. `chainId` is
 * the API's network (`capabilities().chainId`); `issuedAt` unix seconds, at most 5 minutes old when sent;
 * `apiUrl` the API you send it to (the same `apiUrl` as `createP2Flux`) - its origin is in the text, so
 * the signature is good at that deployment only.
 */
export function merchantTokenMessage(chainId, wallet, issuedAt, apiUrl) {
    return [
        'P2Flux merchant token',
        '',
        'This signature only raises your P2Flux API limits. It moves no funds and approves nothing.',
        '',
        `Wallet: ${wallet.toLowerCase()}`,
        `API: ${new URL(apiUrl).origin}`,
        `Chain ID: ${chainId}`,
        `Issued at: ${issuedAt}`,
    ].join('\n');
}
/**
 * The exact text a receiving wallet signs (`personal_sign`) for `setExchangeSeller()`: turns "Pay from an
 * exchange" on or off. `issuedAt` unix seconds, at most 5 minutes old and newer than the last one accepted.
 */
export function exchangeOptInMessage(chainId, wallet, action, issuedAt, apiUrl) {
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
    ].join('\n');
}
const exchangePayment = (body) => {
    const opt = (k, name) => (body[k] === undefined ? {} : { [name]: body[k] });
    return {
        reference: body.reference,
        status: (body.status ?? 'none'),
        ...opt('chain_id', 'chainId'),
        ...opt('token', 'token'),
        ...opt('recipient', 'recipient'),
        ...opt('amount', 'amount'),
        ...opt('amount_units', 'amountUnits'),
        ...opt('price_units', 'priceUnits'),
        ...opt('tolerance_bps', 'toleranceBps'),
        ...opt('expires_at', 'expiresAt'),
        ...opt('received_units', 'receivedUnits'),
        ...opt('missing_units', 'missingUnits'),
        ...opt('extra_units', 'extraUnits'),
        ...opt('watch_until', 'watchUntil'),
        confirmationsRequired: (body.confirmations_required ?? null),
        txHashes: (body.tx_hashes ?? []),
        possible: (body.possible ?? []).map((p) => ({
            amount: p.amount, amountUnits: p.amount_units, at: p.at,
        })),
        raw: body,
    };
};
/** A Tron push order in the exchange shape: Tron lists `tx_ids` (no 0x) where Base lists `tx_hashes`. */
const tronExchange = (body) => ({
    ...body,
    tx_hashes: Array.isArray(body.tx_ids) ? body.tx_ids : [],
});
const exchangeEcho = (body) => ({
    ...(body.exchange === true ? { exchange: true } : {}),
    ...(typeof body.exchange_tolerance_bps === 'number' ? { exchangeToleranceBps: body.exchange_tolerance_bps } : {}),
});
/* Contracts v2: present only on v2 answers, so a v1 answer reads exactly as before. */
const v2Echo = (body) => (body.contract_version === 2 ? { contractVersion: 2 } : {});
const pendingFeeChange = (p) => ({
    feeBps: p.fee_bps,
    fixedNetworkFeeUnits: p.fixed_network_fee_units,
    partnerRate: p.partner_rate,
    effectiveAt: p.effective_at,
});
const pendingOf = (b) => ({
    ...(b.pending_change && typeof b.pending_change === 'object' ? { pendingChange: pendingFeeChange(b.pending_change) } : {}),
    ...(Array.isArray(b.pending_changes) ? { pendingChanges: b.pending_changes.map(pendingFeeChange) } : {}),
});
const paymentFees = (f) => ({
    paymentFeeUnits: f.payment_fee_units,
    // Tron names it fixed_fee_units.
    fixedNetworkFeeUnits: (f.fixed_network_fee_units ?? f.fixed_fee_units),
    merchantNetUnits: f.merchant_net_units,
    ...(typeof f.fee_bps === 'number' ? { feeBps: f.fee_bps } : {}),
    ...(typeof f.partner_rate === 'boolean' ? { partnerRate: f.partner_rate } : {}),
    ...pendingOf(f),
});
const hexBytes = (hex) => Uint8Array.from(hex.slice(2).match(/../g) ?? [], (h) => parseInt(h, 16));
/**
 * Does this on-chain `reference` commit to your `merchantRef`? True exactly when
 * `reference == keccak256("p2flux.merchant_ref.v1" || salt || merchantRef)`, computed here with no
 * call to P2Flux - so you, or an auditor you hand the salt to, can prove the payment on chain was
 * CREATED WITH that merchantRef. Not who created it: anyone can create a payment to any wallet with any
 * merchantRef. Ownership comes from your own records (the intent or reference you stored for the order)
 * or `merchantRefVerified` (the creator proved control of the receiving wallet). `salt` is the
 * `referenceSalt` the payment came back with. Malformed input is false.
 */
export function checkMerchantRef(reference, salt, merchantRef) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(reference) || !/^0x[0-9a-fA-F]{64}$/.test(salt) || !MERCHANT_REF.test(merchantRef))
        return false;
    const domain = new TextEncoder().encode('p2flux.merchant_ref.v1');
    const ref = new TextEncoder().encode(merchantRef);
    const bytes = new Uint8Array(domain.length + 32 + ref.length);
    bytes.set(domain);
    bytes.set(hexBytes(salt), domain.length);
    bytes.set(ref, domain.length + 32);
    return keccak256(bytes) === reference.toLowerCase();
}
const fromBase64Url = (s) => {
    if (!/^[A-Za-z0-9_-]*$/.test(s))
        throw new TypeError('not base64url');
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
};
/* WebCrypto: global in browsers and Node 19+; Node 18 has it only as node:crypto's `webcrypto`. The
 * specifier is a variable so a browser bundle never tries to resolve node:crypto. */
const subtleCrypto = async () => {
    if (globalThis.crypto?.subtle)
        return globalThis.crypto.subtle;
    const specifier = 'node:crypto';
    return (await import(/* @vite-ignore */ specifier)).webcrypto.subtle;
};
/**
 * The `p2flux-signature` header (`t=<unix>,kid=<id>,v1=<base64url Ed25519>`) checked over the bytes
 * `${t}.${body}`. Resolves to WEBHOOK_TOO_OLD, WEBHOOK_SIGNATURE_INVALID, or null when it verifies.
 * `keyFor` may be asked twice for a kid it does not know (key rotation).
 */
const checkSignature = async (body, header, keyFor, toleranceSec, now) => {
    const parts = {};
    for (const part of String(header).split(',')) {
        const i = part.indexOf('=');
        if (i > 0)
            parts[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    const { t, kid, v1 } = parts;
    if (!t || !/^\d{1,12}$/.test(t) || !kid || !v1)
        return 'WEBHOOK_SIGNATURE_INVALID';
    const key = (await keyFor(kid, false)) ?? (await keyFor(kid, true));
    if (!key)
        return 'WEBHOOK_SIGNATURE_INVALID';
    try {
        const subtle = await subtleCrypto();
        const publicKey = await subtle.importKey('raw', fromBase64Url(key), { name: 'Ed25519' }, false, ['verify']);
        const prefix = new TextEncoder().encode(`${t}.`);
        const signedBytes = new Uint8Array(prefix.length + body.length);
        signedBytes.set(prefix);
        signedBytes.set(body, prefix.length);
        if (!(await subtle.verify({ name: 'Ed25519' }, publicKey, fromBase64Url(v1), signedBytes)))
            return 'WEBHOOK_SIGNATURE_INVALID';
    }
    catch {
        return 'WEBHOOK_SIGNATURE_INVALID';
    }
    // Checked after the signature, so a stale answer is only ever given about a genuine P2Flux event.
    return Math.abs(now - Number(t)) > toleranceSec ? 'WEBHOOK_TOO_OLD' : null;
};
/**
 * Options the Tron API does not have, refused here before any request: a clear INVALID_REQUEST naming them
 * (`raw.options`, `raw.detail`) instead of the Tron API's bare 400 for an unknown field.
 */
const baseOnly = (given) => {
    const used = Object.keys(given).filter((k) => given[k] !== undefined);
    return used.length === 0
        ? null
        : { error: 'INVALID_REQUEST', action: 'INVALID_REQUEST', reason: 'BASE_ONLY_OPTION', options: used, detail: `not available on Tron: ${used.join(', ')}` };
};
const refuseOnTron = (given) => {
    const refused = baseOnly(given);
    if (refused)
        throw new P2FluxError('INVALID_REQUEST', 'INVALID_REQUEST', refused);
};
/**
 * A Base-only call given a Tron token or address: refused here, never sent to the Base API (which would only say
 * the token is invalid). `raw.reason` TRON_NOT_SUPPORTED_HERE; Tron's own route, where one exists, is reached
 * with `p2flux.tron.post`.
 */
const baseOnlyCall = (method, ...values) => {
    if (values.some((v) => tronToken(v) || (typeof v === 'string' && TRON_ADDRESS.test(v)))) {
        throw new P2FluxError('INVALID_REQUEST', 'INVALID_REQUEST', {
            error: 'INVALID_REQUEST',
            action: 'INVALID_REQUEST',
            reason: 'TRON_NOT_SUPPORTED_HERE',
            method,
            detail: `${method} is not available on Tron (use p2flux.tron.post for the Tron API's own routes)`,
        });
    }
};
/**
 * The Tron capabilities answer (one `token`, `operations` as objects) in the Base shape. The Tron answer does not
 * name the USDT contract: `address` is empty (resolvePayment's `token` has it). The buyer pays Tron's network
 * cost itself (TRX or energy; GasFree is an operation, not a gas mode), and nothing is sponsored by contract.
 */
const tronTokens = (body) => {
    const token = (body.token ?? {});
    if (typeof token.symbol !== 'string')
        return [];
    const ops = (body.operations ?? {});
    const oneTime = ops.one_time_payment;
    return [{
            address: typeof token.address === 'string' ? token.address : '',
            symbol: token.symbol,
            decimals: token.decimals,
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
        }];
};
export function createP2Flux(options) {
    const base = options.apiUrl.replace(/\/$/, '');
    const timeoutMs = options.timeoutMs ?? 60_000;
    const fetchImpl = options.fetch ?? globalThis.fetch;
    const limitHeaders = {
        'content-type': 'application/json',
        ...(options.merchantToken ? { 'p2flux-merchant-token': options.merchantToken } : {}),
        ...(options.partnerKey ? { 'p2flux-partner-key': options.partnerKey } : {}),
    };
    /* The Tron API: its own process with the same /v1 paths, under /tron on P2Flux's hosts. Resolved here and
     * only checked when a Tron call is made, so a Base-only merchant never meets it. */
    const tronBase = (options.tronApiUrl ?? (TRON_DEFAULT.has(base) ? `${base}/tron` : '')).replace(/\/$/, '');
    const send = async (root, path, body, method = 'POST') => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const res = await fetchImpl(`${root}${path}`, {
                method,
                headers: limitHeaders,
                ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
                signal: controller.signal,
            });
            const parsed = (await res.json().catch(() => ({})));
            return { httpStatus: res.status, body: parsed };
        }
        catch {
            // Unreachable API, DNS failure, timeout: never a payment outcome, always retryable. The
            // charge may or may not have landed - retrying is safe either way, which is the point.
            throw new P2FluxError('NETWORK_ERROR', 'RETRY_LATER');
        }
        finally {
            clearTimeout(timer);
        }
    };
    const post = (path, body) => send(base, path, body);
    /** Throwing variant for non-charge calls, where every failure really is exceptional. */
    const postOrThrow = async (path, body) => {
        const { httpStatus, body: payload } = await post(path, body);
        if (httpStatus >= 400) {
            const status = payload.error ?? 'INTERNAL_ERROR';
            throw new P2FluxError(status, ACTIONS[status] ?? 'RETRY_LATER', payload);
        }
        return payload;
    };
    const tronRequest = async (path, body, method = 'POST') => {
        if (!tronBase)
            throw new P2FluxError('TRON_NOT_CONFIGURED', 'INVALID_REQUEST');
        return send(tronBase, path, body, method);
    };
    /* As postOrThrow; a code this SDK does not know yet keeps the action the Tron API sent with it. */
    const tronPostOrThrow = async (path, body, method = 'POST') => {
        const { httpStatus, body: payload } = await tronRequest(path, body, method);
        if (httpStatus >= 400) {
            const status = payload.error ?? 'INTERNAL_ERROR';
            throw new P2FluxError(status, ACTIONS[status] ?? payload.action ?? 'RETRY_LATER', payload);
        }
        return payload;
    };
    /* The Tron recurring contract (base58): the Tron setup answer does not name it, capabilities does. Asked once per
     * client; a failed ask is not kept, and leaves `contract` empty rather than failing the subscription. */
    let tronContract;
    const tronSubscriptionContract = () => {
        tronContract ??= tronPostOrThrow('/v1/capabilities', undefined, 'GET').then((b) => (b.operations?.subscription?.contract ?? ''), () => {
            tronContract = undefined;
            return '';
        });
        return tronContract;
    };
    /** The API a call goes to: Base, exactly as before, unless the token or address is Tron's. */
    const api = (tron) => (tron ? { post: tronRequest, postOrThrow: tronPostOrThrow } : { post, postOrThrow });
    /* A charge answer, whether it came from /v1/charges or from "collect now" on a payment link. */
    const chargeAt = async (path, payload, tron = false, refused = null) => {
        const body = refused !== null ? refused : await api(tron)
            .post(path, payload)
            .then((res) => res.body)
            // An unreachable API is not a payment outcome, but a merchant loop should not have to
            // try/catch around it either: it comes back as NETWORK_ERROR / RETRY_LATER like any other
            // retryable result. The charge may or may not have landed; retrying is safe either way.
            .catch((err) => err instanceof P2FluxError ? { error: err.status } : Promise.reject(err));
        const status = (body.status ?? body.error ?? 'INTERNAL_ERROR');
        const action = (body.action ?? ACTIONS[status] ?? 'RETRY_LATER');
        return {
            status,
            ok: status === 'CHARGED' || status === 'ALREADY_CHARGED',
            alreadyPaid: status === 'ALREADY_CHARGED',
            action,
            // WAIT is retryable in the only sense that matters here: ask the same question again.
            retryable: action === 'RETRY_LATER' || action === 'WAIT',
            txHash: body.tx_hash,
            amount: body.amount,
            subscriptionId: body.subscription_id,
            periodIndex: body.period_index,
            nextPeriodAt: body.next_period_at,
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
        };
    };
    /* The webhook signing keys from capabilities: fetched once, again only for a kid not seen yet
     * (a rotation), and then at most once a minute so forged kids cannot make every check a fetch.
     * A failed refetch keeps the keys already known: the map is swapped only after a good answer. */
    let knownKeys;
    let keysAt = 0;
    let keysFetch;
    const fetchKeys = () => (keysFetch ??= client
        .capabilities()
        .then((c) => {
        knownKeys = Object.fromEntries((c.webhookSigningKeys ?? []).map((k) => [k.kid, k.publicKey]));
    })
        .finally(() => (keysFetch = undefined)));
    const signingKey = async (kid, retry) => {
        if (!knownKeys || retry) {
            if (knownKeys && Date.now() - keysAt <= 60_000)
                return undefined;
            keysAt = Date.now();
            await fetchKeys();
        }
        return Object.hasOwn(knownKeys, kid) ? knownKeys[kid] : undefined;
    };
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
        async verifyWebhook(rawBody, header, options = {}) {
            const bytes = typeof rawBody === 'string' ? new TextEncoder().encode(rawBody) : rawBody;
            const keys = options.keys;
            const tolerance = options.toleranceSec ?? 300;
            if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0)
                throw new TypeError('toleranceSec must be a finite number of seconds, 0 or more');
            const failure = await checkSignature(bytes, header, keys ? async (kid) => (Object.hasOwn(keys, kid) ? keys[kid] : undefined) : signingKey, tolerance, options.now ?? Math.floor(Date.now() / 1000));
            if (failure)
                throw new P2FluxError(failure, 'INVALID_REQUEST');
            try {
                return JSON.parse(new TextDecoder().decode(bytes));
            }
            catch {
                throw new P2FluxError('WEBHOOK_SIGNATURE_INVALID', 'INVALID_REQUEST', { reason: 'MALFORMED' });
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
        checkoutLink(page, token) {
            if (!CHECKOUT_PAGES.has(page))
                throw new TypeError(`unknown checkout page: ${page}`);
            if (!token)
                throw new TypeError('checkoutLink needs a token');
            const checkout = checkoutBase(base, options.checkoutUrl);
            if (!checkout)
                throw new TypeError('checkoutUrl is required for this apiUrl');
            return `${checkout}/#/${page}/${encodeURIComponent(token)}`;
        },
        /**
         * Create a signed one-time payment intent.
         *
         * The intent is a capability for exactly this recipient and amount - nothing else can settle
         * against it. Hand it to the buyer as a checkout link fragment (`#/pay/<intent>`); the fragment
         * never reaches a server log or a Referer header. Store the intent with your order: verify,
         * recovery and refunds all start from it.
         */
        async createPayment(terms) {
            // A `T...` recipient is a Tron-only merchant: the Tron API (which refuses the Base-only options).
            const tron = TRON_ADDRESS.test(terms.recipient);
            if (tron) {
                const { gasPaymentMode, contractVersion, privatePayment, exchange, exchangeToleranceBps, confirmation, tronRecipient } = terms;
                refuseOnTron({ gasPaymentMode, contractVersion, privatePayment, exchange, exchangeToleranceBps, confirmation, tronRecipient });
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
            });
            const pay = (body.pay ?? {});
            return {
                intent: body.intent,
                reference: body.reference,
                amount: body.amount,
                expiresAt: body.expires_at,
                pay: {
                    chainId: pay.chain_id,
                    splitter: pay.splitter,
                    token: pay.token,
                    recipient: pay.recipient,
                    amountUnits: pay.amount_units,
                    // Tron's pay block has no splitter (USDT goes straight to the merchant) and no reference of its own.
                    reference: (pay.reference ?? body.reference),
                },
                ...(body.notify_url ? { notifyUrl: body.notify_url } : {}),
                ...(body.return_url ? { returnUrl: body.return_url } : {}),
                ...(body.private_payment === 'hinkal' ? { privatePayment: 'hinkal' } : {}),
                ...(body.checkout_url ? { checkoutUrl: body.checkout_url } : {}),
                ...merchantRefOf(body),
                ...exchangeEcho(body),
                ...v2Echo(body),
                ...(body.fees && typeof body.fees === 'object' ? { fees: paymentFees(body.fees) } : {}),
                network: networkOf(body, tron),
                ...(typeof body.tron_recipient === 'string' ? { tronRecipient: body.tron_recipient } : {}),
                ...(body.notify_duplicates === true ? { notifyDuplicates: true } : {}),
                raw: body,
            };
        },
        /**
         * The authoritative terms for a checkout to display, read back from the intent itself.
         * `sponsored: true` (v2 `auto` payments only, buyer without ETH) also prices the sponsored payment.
         */
        async resolvePayment(intent, options = {}) {
            const tron = tronToken(intent);
            if (tron)
                refuseOnTron({ sponsored: options.sponsored === true ? true : undefined });
            const raw = await api(tron).postOrThrow('/v1/payments/resolve', { intent, ...(options.sponsored === true ? { sponsored: true } : {}) });
            // Tron states the recipient, token, chain and units inside `pay`.
            const body = tron ? { ...(raw.pay ?? {}), ...raw } : raw;
            return {
                recipient: body.recipient,
                amount: body.amount,
                amountUnits: body.amount_units,
                token: body.token,
                splitter: body.splitter,
                chainId: body.chain_id,
                reference: body.reference,
                expiresAt: body.expires_at,
                confirmationsRequired: (body.confirmations_required ?? null),
                gasPaymentMode: (body.gas_payment_mode ?? 'native'),
                ...v2Echo(body),
                ...(body.network_fee_quote === undefined
                    ? {}
                    : { networkFeeQuote: networkFeeQuote(body.network_fee_quote) }),
                ...(body.return_url ? { returnUrl: body.return_url } : {}),
                ...(body.private_payment === 'hinkal' ? { privatePayment: 'hinkal' } : {}),
                ...refEcho(body),
                ...exchangeEcho(body),
                ...(body.exchange_started === true ? { exchangeStarted: true } : {}),
                network: networkOf(raw, tron),
                raw,
            };
        },
        /**
         * The buyer chose to pay from an exchange: the exact amount (price plus unique cents), the seller's
         * address and the window. Asking again returns the same order. Only for a payment made with `exchange`.
         */
        async startExchangePayment(intent) {
            // Tron: the push order's exchange path (one transfer from the exchange, fee on the seller's invoice).
            if (tronToken(intent))
                return exchangePayment(tronExchange(await tronPostOrThrow('/v1/payments/push/start', { intent })));
            return exchangePayment(await postOrThrow('/v1/payments/exchange', { intent }));
        },
        /**
         * Where an exchange payment stands, from P2Flux's record (no chain read). The way to confirm an
         * exchange webhook (`data.exchange` true): fulfil on `paid` or `overpaid` only.
         */
        async exchangePaymentStatus(intent) {
            if (tronToken(intent))
                return exchangePayment(tronExchange(await tronPostOrThrow('/v1/payments/push/status', { intent })));
            return exchangePayment(await postOrThrow('/v1/payments/exchange/status', { intent }));
        },
        /**
         * Seller only (`merchantToken` for the receiving wallet; a partner key is refused): count a possible payment
         * (from `payment.possible`), or a late one, for this order. Refused once the order is paid.
         */
        async acceptExchangePayment(args) {
            // Tron names a transfer by its transaction alone: `logIndex` is not sent.
            if (tronToken(args.intent))
                return exchangePayment(tronExchange(await tronPostOrThrow('/v1/payments/push/accept', { intent: args.intent, tx_id: bareTx(args.txHash) })));
            return exchangePayment(await postOrThrow('/v1/payments/exchange/accept', { intent: args.intent, tx_hash: args.txHash, log_index: args.logIndex }));
        },
        /**
         * Turn "Pay from an exchange" on or off for a receiving wallet: sign `exchangeOptInMessage(...)` with
         * it, or omit `signature` / `issuedAt` when this client carries a `merchantToken` for that wallet.
         */
        async setExchangeSeller(args) {
            // Tron: only with this client's merchant token for the wallet (no signed opt-in message on Tron).
            if (TRON_ADDRESS.test(args.wallet)) {
                refuseOnTron({ issuedAt: args.issuedAt, signature: args.signature });
                const body = await tronPostOrThrow('/v1/push/exchange', { recipient: args.wallet, enabled: args.action === 'enable' });
                return { wallet: body.wallet, exchangeEnabled: body.exchange_enabled === true, raw: body };
            }
            const body = await postOrThrow('/v1/exchange/sellers', {
                wallet: args.wallet,
                action: args.action,
                ...(args.issuedAt === undefined ? {} : { issued_at: args.issuedAt }),
                ...(args.signature === undefined ? {} : { signature: args.signature }),
            });
            return { wallet: body.wallet, exchangeEnabled: body.exchange_enabled === true, raw: body };
        },
        /** Whether "Pay from an exchange" is on for a wallet. Public, no chain read. */
        async exchangeSellerStatus(wallet) {
            const body = TRON_ADDRESS.test(wallet)
                ? await tronPostOrThrow('/v1/push/exchange/status', { recipient: wallet })
                : await postOrThrow('/v1/exchange/sellers/status', { wallet });
            return { wallet: body.wallet, exchangeEnabled: body.exchange_enabled === true, raw: body };
        },
        /**
         * Settle a payment whose buyer holds no native currency.
         *
         * The buyer signs the token authorization the checkout showed them; this hands that signature to
         * P2Flux, which sends the transaction and takes the quoted network fee out of the same
         * authorization. `CONFIRMING` means it is in flight - ask `verifyPayment` about the hash rather
         * than calling this again, because the buyer's authorization may already be spent.
         */
        async sponsorPayment(args) {
            baseOnlyCall('sponsorPayment', args.intent, args.payer);
            const body = await postOrThrow('/v1/payments/sponsor', {
                intent: args.intent,
                quote: args.quote,
                payer: args.payer,
                signature: args.signature,
            });
            return {
                status: body.status,
                txHash: body.tx_hash,
                reference: body.reference,
                networkFeeUnits: body.network_fee_units,
                fixedNetworkFeeUnits: body.fixed_network_fee_units,
                buyerTotalUnits: body.buyer_total_units,
                ...(body.native_gas_spent_wei === undefined
                    ? {}
                    : { nativeGasSpentWei: body.native_gas_spent_wei }),
                ...(body.block_number === undefined ? {} : { blockNumber: body.block_number }),
                raw: body,
            };
        },
        /**
         * Carry a customer's signed allowance change onto the chain.
         *
         * `allowanceUnits: '0'` removes the allowance, which stops collection - it does NOT revoke the
         * recurring authorization, which only the payer's own transaction can do. Report the two
         * separately to customers.
         */
        async submitAllowanceRestore(args) {
            baseOnlyCall('submitAllowanceRestore', args.approveToken);
            return postOrThrow('/v1/allowances/restore/submit', {
                approve_token: args.approveToken,
                quote: args.quote,
                permit_signature: args.permitSignature,
                network_fee_signature: args.networkFeeSignature,
                ...(args.allowanceUnits === undefined ? {} : { allowance_units: args.allowanceUnits }),
                ...(args.permitNonce === undefined ? {} : { permit_nonce: args.permitNonce }),
            });
        },
        /**
         * ECB daily euro reference rates for USD and GBP, `from`..`to` (YYYY-MM-DD, at most 366 days), from
         * P2Flux's own copy. For statements in EUR or GBP; USDC counts as USD 1:1.
         */
        async rates(range) {
            const body = await postOrThrow('/v1/rates', { from: range.from, to: range.to });
            const days = (body.rates ?? {});
            return {
                source: 'ECB',
                base: 'EUR',
                fetchedAt: body.fetched_at,
                rates: Object.fromEntries(Object.entries(days).map(([day, r]) => [day, { USD: r.USD, GBP: r.GBP, rateDate: r.rate_date }])),
            };
        },
        /**
         * Prove your receiving wallet once for higher limits: sign `merchantTokenMessage(chainId, wallet,
         * issuedAt, apiUrl)` with that wallet (`personal_sign`; a Safe works too), then pass the token back as
         * `createP2Flux({ merchantToken })`. Valid 30 days; it moves no money and opens no data.
         */
        async createMerchantToken(input) {
            // A `T...` wallet signs `tronMerchantTokenMessage` (TronLink signMessageV2); its token is good at the Tron API only.
            const body = await api(TRON_ADDRESS.test(input.wallet)).postOrThrow('/v1/merchant-token', { wallet: input.wallet, signature: input.signature, issued_at: input.issuedAt });
            return { merchantToken: body.merchant_token, wallet: body.wallet, expiresAt: body.expires_at, raw: body };
        },
        /**
         * What this deployment supports, before you offer a buyer anything.
         *
         * Read it once at start-up rather than per checkout: it changes only when the deployment does.
         */
        async capabilities(options = {}) {
            const tron = options.network === 'tron';
            // POST, not GET: the endpoint answers both, and POST is the one shape every transport a host
            // might inject can make. The Tron API answers GET only.
            const body = tron ? await tronPostOrThrow('/v1/capabilities', undefined, 'GET') : await postOrThrow('/v1/capabilities', {});
            return {
                chainId: body.chain_id,
                network: body.network,
                nativeCurrency: body.native_currency,
                // Tron answers without `supported` (and with `token` and `operations` in its own shape: read `raw`).
                supported: tron ? typeof body.chain_id === 'number' : Boolean(body.supported),
                tokens: tron ? tronTokens(body) : (body.tokens ?? []).map((token) => ({
                    address: token.address,
                    symbol: token.symbol,
                    decimals: token.decimals,
                    gasPaymentModes: token.gas_payment_modes,
                    fixedNetworkFeeUnits: token.fixed_network_fee_units,
                    operations: (token.operations ?? {}),
                    sponsorContracts: (token.sponsor_contracts ?? {}),
                    zeroNativeRevoke: Boolean(token.zero_native_revoke),
                })),
                ...(Array.isArray(body.webhook_signing_keys)
                    ? {
                        webhookSigningKeys: body.webhook_signing_keys.map((k) => ({
                            kid: k.kid,
                            alg: k.alg,
                            publicKey: k.public_key,
                        })),
                    }
                    : {}),
                raw: body,
            };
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
        async verifyPayment(intent, txHash, settlementReceipt) {
            const tron = tronToken(intent);
            if (tron)
                refuseOnTron({ settlementReceipt });
            const body = tron
                ? await tronPostOrThrow('/v1/payments/verify', { intent, ...(txHash ? { tx_id: bareTx(txHash) } : {}) })
                : await postOrThrow('/v1/payments/verify', {
                    intent,
                    // A Tron-style id (64 hex, no 0x, as normalizeWebhookEvent gives) for a dual order: Base needs the 0x.
                    tx_hash: /^[0-9a-fA-F]{64}$/.test(txHash) ? `0x${txHash}` : txHash,
                    ...(settlementReceipt === undefined ? {} : { settlement_receipt: settlementReceipt }),
                });
            const network = networkOf(body, tron);
            if (body.valid === true) {
                return {
                    valid: true,
                    txHash: (body.tx_hash ?? (typeof body.tx_id === 'string' ? `0x${body.tx_id}` : undefined)),
                    reference: body.reference,
                    amount: body.amount,
                    blockNumber: body.block_number,
                    blockHash: body.block_hash,
                    settlementReceipt: body.settlement_receipt,
                    // The Tron API's accounting has its own fields (gross_units, ...): read it from `raw`.
                    ...(body.accounting === undefined || tron
                        ? {}
                        : { accounting: paymentAccounting(body.accounting) }),
                    ...(body.gas_payment_mode === undefined
                        ? {}
                        : { gasPaymentMode: body.gas_payment_mode }),
                    ...(body.screening === undefined ? {} : { screening: body.screening }),
                    ...merchantRefOf(body),
                    network,
                    ...txIdOf(body, network),
                    ...(typeof body.status === 'string' ? { status: body.status } : {}),
                    ...(Array.isArray(body.tx_ids) ? { txIds: body.tx_ids } : {}),
                    ...(typeof body.paid === 'string' ? { paid: body.paid } : {}),
                    ...(typeof body.payer === 'string' ? { payer: body.payer } : {}),
                    ...(typeof body.paid_at === 'number' ? { paidAt: body.paid_at } : {}),
                    ...(typeof body.late === 'boolean' ? { late: body.late } : {}),
                    ...orderPayments(body),
                    raw: body,
                };
            }
            /* Base's shape for a payment that arrived and is settling (about a minute on Tron): PAYMENT_CONFIRMING / WAIT,
             * never "not found" - a cron must not give up on it. Tron's own word ('confirming') stays in `status`. */
            const settling = tron && body.status === 'confirming';
            const code = (settling ? 'PAYMENT_CONFIRMING' : (body.code ?? 'INTERNAL_ERROR'));
            return {
                valid: false,
                code,
                action: ACTIONS[code] ?? (tron ? body.action : undefined) ?? 'RETRY_LATER',
                ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
                network,
                ...(typeof body.status === 'string' ? { status: body.status } : {}),
                ...(typeof body.refund_reference === 'string' ? { refundReference: body.refund_reference } : {}),
                ...paymentWindow(body),
                raw: body,
            };
        },
        /**
         * Create subscription terms and a signed setup token.
         *
         * `period` is seconds - on-chain periods are seconds, however your plans phrase it. Hand the
         * token to the customer as `#/subscribe/<setup_token>`; their wallet authorizes, and the
         * finalize step turns their signature into the `p2s2.` charge capability your renewal job uses.
         * Keep the returned `salt`: it is how you prove a returned capability came from THIS checkout.
         */
        async createSubscription(terms) {
            // A `T...` recipient: a subscription on Tron, renewed on Tron (no cross-network subscriptions).
            const tron = TRON_ADDRESS.test(terms.recipient);
            if (tron)
                refuseOnTron({ allowance: terms.allowance, returnUrl: terms.returnUrl, contractVersion: terms.contractVersion, tronRecipient: terms.tronRecipient });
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
            });
            /* Tron answers `setup` (not `setup_token`) and states the chain and salt only inside it. The salt is
             * what ties a `subscription.created` event to this setup (`handleSubscriptionCreated`). */
            const setup = (body.setup_token ?? body.setup);
            const inside = tron ? tokenPayload(setup) : {};
            return {
                setupToken: setup,
                expiresAt: body.expires_at,
                chainId: (body.chain_id ?? inside.chain),
                contract: (body.contract ?? (tron ? await tronSubscriptionContract() : undefined)),
                amount: body.amount,
                salt: (body.salt ?? inside.salt),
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
            };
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
        async handleSubscriptionCreated(rawBody, signature, expect) {
            /* Base salts are decimal; Tron salts are 32 bytes of hex, accepted only for a Tron event (its capability is
             * `p2ts1`), so a Base call with a hex salt throws exactly as before. Read unverified, only to pick the rule. */
            const tronEvent = () => {
                try {
                    return tronToken(JSON.parse(rawBody)?.data?.subscription);
                }
                catch {
                    return false;
                }
            };
            const saltOk = typeof expect?.salt === 'string' && (/^\d{1,78}$/.test(expect.salt) || (/^0x[0-9a-fA-F]{64}$/.test(expect.salt) && typeof rawBody === 'string' && tronEvent()));
            if (!expect || !saltOk)
                throw new TypeError('handleSubscriptionCreated needs the salt createSubscription returned');
            if (typeof rawBody !== 'string')
                throw new TypeError('handleSubscriptionCreated needs the raw body as a string');
            try {
                await client.verifyWebhook(rawBody, signature ?? '', expect);
            }
            catch (err) {
                if (err instanceof P2FluxError && err.action === 'INVALID_REQUEST')
                    return { confirmed: false, eventId: '', type: '', reason: err.status };
                throw err;
            }
            let event = {};
            try {
                event = JSON.parse(rawBody);
            }
            catch {
                return { confirmed: false, eventId: '', type: '', reason: 'MALFORMED' };
            }
            const eventId = typeof event?.id === 'string' ? event.id : '';
            const type = typeof event?.type === 'string' ? event.type : '';
            const data = (event?.data && typeof event.data === 'object' ? event.data : {});
            const no = (reason) => ({ confirmed: false, eventId, type, reason });
            if (type !== 'subscription.created')
                return no('UNKNOWN_EVENT');
            /* A Tron event carries no salt of its own: it is inside the capability (`p2ts1`), read locally first and
             * trusted only once the Tron API accepted that capability as its own (the status call below). */
            const tron = tronToken(data.subscription);
            const capability = tron ? tokenPayload(data.subscription) : {};
            /* P2F-DUAL-SUB-001: the Tron signup of a dual Base setup. Its Tron salt is derived from the Base salt (the one you
             * stored), so the capability itself proves which Base setup it came from - checked here, not taken from the event. */
            const dualSalt = tron && /^\d{1,78}$/.test(expect.salt) ? keccak256(new TextEncoder().encode(`p2flux.dual-sub.tron:${expect.salt}`)) : null;
            const salt = tron ? (dualSalt !== null && typeof capability.salt === 'string' && capability.salt.toLowerCase() === dualSalt ? expect.salt : capability.salt) : data.salt;
            if (typeof data.subscription !== 'string' || typeof data.subscription_id !== 'string' || typeof salt !== 'string')
                return no('MALFORMED');
            // Read locally first: an event for somebody else's setup costs no API call.
            if (salt.toLowerCase() !== expect.salt.toLowerCase())
                return no('NOT_YOUR_SETUP');
            /* A second subscription of one direct Tron setup (H): signed by P2Flux, so `duplicate_of` is the API's word (no status call needed). Not
             * confirmed - no capability handed over, nothing to activate - but named, so the first payment gets refunded. */
            if (typeof data.duplicate_of === 'string') {
                const duplicate = duplicateOf(data.duplicate);
                return { ...no('DUPLICATE_SETUP_USE'), ...(duplicate ? { duplicate } : {}), subscriptionId: data.subscription_id.toLowerCase(), duplicateOf: data.duplicate_of.toLowerCase(), payer: typeof data.payer === 'string' ? (tron ? data.payer : data.payer.toLowerCase()) : '', network: tron ? 'tron' : 'base' };
            }
            // The reference is the API's own token: what IT says the terms are is what a charge will collect.
            let terms;
            try {
                const st = await client.status(data.subscription);
                terms = tron
                    ? { salt: capability.salt, recipient: st.raw.recipient, amount_units: capability.amount, period: capability.period }
                    : (st.raw.terms ?? {});
            }
            catch (err) {
                if (err instanceof P2FluxError && err.action === 'INVALID_REQUEST')
                    return no(err.status);
                throw err;
            }
            if (String(terms.salt ?? '').toLowerCase() !== (dualSalt ?? expect.salt).toLowerCase())
                return no('NOT_YOUR_SETUP');
            const same = (key, want) => want === undefined || String(terms[key] ?? '').toLowerCase() === String(want).toLowerCase();
            // A Tron signup of a dual setup is paid to your Tron wallet: checked against `tronRecipient` (exactly: base58 is case-sensitive).
            const recipientOk = dualSalt !== null ? expect.tronRecipient === undefined || String(terms.recipient ?? '') === expect.tronRecipient : same('recipient', expect.recipient);
            if (!recipientOk || !same('amount_units', expect.amountUnits) || !same('period', expect.period))
                return no('TERMS_MISMATCH');
            const id = data.subscription_id.toLowerCase();
            return {
                confirmed: true,
                eventId,
                type,
                dedupeKey: id,
                subscription: data.subscription,
                subscriptionId: id,
                // A base58 address is case-sensitive: only a Base one is lowercased.
                payer: typeof data.payer === 'string' ? (tron ? data.payer : data.payer.toLowerCase()) : '',
                allowance: typeof data.allowance === 'string' ? data.allowance : 'unconfirmed',
                allowanceReady: data.allowance_ready === true,
                ...(typeof data.merchant_ref === 'string' ? { merchantRef: data.merchant_ref } : {}),
                network: tron ? 'tron' : 'base',
            };
        },
        /**
         * The authoritative terms plus the exact EIP-712 payload the customer's wallet must sign.
         *
         * `gasPaymentMode: 'payment_token'` with a `payer` is for a customer holding no native currency:
         * instead of sending an approval they sign one, and this prices the transaction P2Flux will send
         * for them. Both fields or neither - the price is for one specific wallet's allowance, which is
         * why the mode is asked for here rather than when the subscription was created.
         */
        async resolveSubscription(setupToken, options = {}) {
            if (tronToken(setupToken)) {
                refuseOnTron({ gasPaymentMode: options.gasPaymentMode });
                const body = await tronPostOrThrow('/v1/subscriptions/resolve', { setup: setupToken, ...(options.payer ? { payer: options.payer } : {}) });
                // Chain, salt and expiry are only inside the setup; `start` and `typed_data` come only with a payer.
                const inside = tokenPayload(setupToken);
                const fees = (body.fees ?? {});
                return {
                    recipient: body.recipient,
                    amount: body.amount,
                    amountUnits: body.amount_units,
                    period: body.period,
                    start: body.start,
                    end: body.end,
                    token: body.token,
                    chainId: inside.chain,
                    contract: body.spender,
                    salt: inside.salt,
                    maxGasReimbursement: body.max_gas_reimbursement,
                    feeBps: fees.fee_bps,
                    networkFee: fees.network_fee,
                    networkFeeUnits: fees.network_fee_units,
                    networkFeeEstimate: null,
                    expiresAt: inside.expires_at,
                    typedData: (body.typed_data ?? {}),
                    network: 'tron',
                    ...(body.used && typeof body.used === 'object' ? { used: { subscriptionId: body.used.subscription_id, state: body.used.state } } : {}),
                    raw: body,
                };
            }
            const sponsored = options.gasPaymentMode === 'payment_token' && options.payer !== undefined;
            const body = await postOrThrow('/v1/subscriptions/resolve', {
                setup_token: setupToken,
                ...(sponsored ? { gas_payment_mode: options.gasPaymentMode, payer: options.payer } : {}),
            });
            return {
                recipient: body.recipient,
                amount: body.amount,
                amountUnits: body.amount_units,
                period: body.period,
                start: body.start,
                end: body.end,
                token: body.token,
                chainId: body.chain_id,
                contract: body.contract,
                salt: body.salt,
                maxGasReimbursement: body.max_gas_reimbursement,
                feeBps: body.fee_bps,
                networkFee: body.network_fee,
                networkFeeUnits: body.network_fee_units,
                networkFeeEstimate: (body.network_fee_estimate ?? null),
                expiresAt: body.expires_at,
                typedData: (body.typed_data ?? {}),
                ...v2Echo(body),
                ...(body.sponsorship_quote === undefined
                    ? {}
                    : {
                        sponsorship: {
                            quote: networkFeeQuote(body.sponsorship_quote),
                            allowancePermit: body.allowance_permit,
                            networkFeeAuthorization: body.network_fee_authorization,
                        },
                    }),
                ...refEcho(body),
                raw: body,
            };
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
        async finalizeSubscription(setupToken, payer, signature, 
        /* For a customer with no native currency: the quote and the two signatures from `resolve`.
         * The capability is minted before any of this is spent, so a sponsorship that fails comes
         * back in `sponsorship` rather than as an error - the subscription is real either way. */
        sponsorship) {
            /* Tron's finalize also needs the `start` the buyer signed (from resolve's typed data), which this signature
             * has no place for: a Tron checkout of your own calls p2flux.tron.post('/v1/subscriptions/finalize', ...). */
            baseOnlyCall('finalizeSubscription', setupToken);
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
            });
            const outcome = body.sponsorship;
            return {
                subscription: body.subscription,
                subscriptionId: body.subscription_id,
                amount: body.amount,
                period: body.period,
                end: body.end,
                ...(outcome === undefined
                    ? {}
                    : {
                        sponsorship: {
                            status: outcome.status,
                            txHash: outcome.tx_hash,
                            code: outcome.code,
                            raw: outcome,
                        },
                    }),
                raw: body,
            };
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
        async charge(subscriptionRef, options = {}) {
            const tron = tronToken(subscriptionRef);
            /* Tron: `merchantRef` is not sent - the Tron charge takes the capability only (core e209537 /v1/charges). It is
             * your own label for this renewal: keep it on your side; the renewal itself goes ahead. */
            return chargeAt('/v1/charges', {
                subscription: subscriptionRef,
                ...(options.merchantRef === undefined || tron ? {} : { merchant_ref: options.merchantRef }),
            }, tron);
        },
        /**
         * Tron: the merchant's own look at a subscription its buyer registered through its setup - `pending` until
         * the buyer paid period 0, then `active` with `subscription`, the capability `charge()` renews with. For a
         * buyer who closed the tab before your page heard of it. Needs a merchant token for the receiving wallet
         * (or a partner key). Base has no such call: its capability comes from the checkout or the webhook.
         */
        async subscriptionRegistered(input) {
            if (input?.network !== 'tron')
                throw new TypeError("subscriptionRegistered is a Tron call: pass network: 'tron'");
            const body = await tronPostOrThrow('/v1/subscriptions/registered', { subscription_id: input.subscriptionId });
            return {
                network: 'tron',
                subscriptionId: body.subscription_id,
                state: body.state,
                ...(typeof body.subscription === 'string' ? { subscription: body.subscription } : {}),
                ...(typeof body.next_charge_at === 'number' ? { nextChargeAt: body.next_charge_at } : {}),
                ...refEcho(body),
                ...(typeof body.duplicate_of === 'string' ? { duplicateOf: body.duplicate_of } : {}),
                ...(duplicateOf(body.duplicate) ? { duplicate: duplicateOf(body.duplicate) } : {}),
                raw: body,
            };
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
        async subscriptionBySetup(setup) {
            if (!tronSetupOrDual(setup))
                throw new TypeError('subscriptionBySetup is a Tron call: pass a Tron setup token (p2tsetup1.) or the Base token of a dual setup (p2setup2.)');
            const body = await tronPostOrThrow('/v1/subscriptions/by-setup', { setup });
            return {
                network: 'tron',
                subscribed: body.subscribed === true,
                state: body.state,
                ...setupSubscriptionOf(body),
                ...(Array.isArray(body.duplicates) ? { duplicates: body.duplicates.map((d) => ({ subscriptionId: d.subscription_id, state: d.state, ...setupSubscriptionOf(d) })) } : {}),
                ...refEcho(body),
                setupExpiresAt: body.setup_expires_at,
                raw: body,
            };
        },
        /**
         * Tron: send the setup's `subscription.created` again - the SAME event (same id, same subscription, same
         * capability), also after its retries ran out; never a new subscription. Needs this client's merchant token for
         * the receiving wallet (or a partner key). Refused: EXCHANGE_NOT_SELLER (reason MERCHANT_TOKEN_REQUIRED),
         * PERMISSION_NOT_FOUND (reason NOT_SUBSCRIBED: nothing paid and confirmed yet), INVALID_REQUEST (reason
         * NO_NOTIFY_URL), RATE_LIMITED (3 an hour per subscription). Answer it with `handleSubscriptionCreated`.
         * Dual setup: its Tron token or the Base setup token (`p2setup2.`) - the event of the setup's Tron subscription.
         */
        async redeliverSubscriptionCreated(setup) {
            if (!tronSetupOrDual(setup))
                throw new TypeError('redeliverSubscriptionCreated is a Tron call: pass a Tron setup token (p2tsetup1.) or the Base token of a dual setup (p2setup2.)');
            const body = await tronPostOrThrow('/v1/subscriptions/redeliver', { setup });
            return { network: 'tron', subscriptionId: body.subscription_id, eventId: body.event_id, queued: body.queued === true, raw: body };
        },
        /**
         * The Tron API itself, for what this client does not wrap: `post(path, body)` answers the body or throws
         * P2FluxError as every other call does. Checkout internals (GasFree, push fee, energy) are not wrapped on purpose.
         */
        tron: {
            post: (path, body = {}) => {
                // A path only: no host, no `..`, no `//` - the merchant token and partner key go wherever the URL points.
                if (!/^\/v1(\/[a-z0-9_-]+)+$/.test(path))
                    throw new TypeError("tron.post needs an API path such as '/v1/subscriptions/finalize'");
                return tronPostOrThrow(path, body);
            },
        },
        // --- payment links -----------------------------------------------------------------------
        /**
         * Create a payment link - nothing is stored. Send `checkoutLink('link', link.link)` to buyers
         * (e-mail, chat, QR); keep `link.manage` for yourself.
         */
        async createPaymentLink(terms) {
            const tron = TRON_ADDRESS.test(terms.recipient);
            if (tron)
                refuseOnTron({ gasPaymentMode: terms.gasPaymentMode, privatePayment: terms.privatePayment, confirmation: terms.confirmation, tronRecipient: terms.tronRecipient, dual: terms.dual, single: terms.single });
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
            });
            return {
                ...linkTerms(body),
                link: body.link,
                manage: body.manage,
                ...(body.notify_url ? { notifyUrl: body.notify_url } : {}),
                ...(body.checkout_url ? { checkoutUrl: body.checkout_url } : {}),
                ...(body.notify_duplicates === true ? { notifyDuplicates: true } : {}),
                raw: body,
            };
        },
        /**
         * What a buyer's checkout does with a link: an intent (one-time kinds) or a setup token
         * (subscriptions). Only needed for a checkout of your own; the P2Flux checkout calls it itself.
         */
        async openPaymentLink(link, payer) {
            return api(tronToken(link)).postOrThrow('/v1/links/open', { link, ...(payer ? { payer } : {}) });
        },
        /**
         * For a checkout of your own: join a subscription link with the capability the buyer just signed
         * (finalizeSubscription). P2Flux charges the first period at once and keeps the subscription only
         * when that charge landed or is on its way. Same answers as `charge()`, never throws.
         */
        async subscribePaymentLink(link, subscriptionRef) {
            // Tron's link subscribe takes the setup and the buyer's signature, not a capability: p2flux.tron.post.
            baseOnlyCall('subscribePaymentLink', link, subscriptionRef);
            const result = await chargeAt('/v1/links/subscribe', { link, subscription: subscriptionRef });
            const by = result.raw.collected_by;
            return { ...result, ...(by ? { collectedBy: by } : {}) };
        },
        /** What a link has collected. With `{ manage }`: who paid, every payment, every subscriber. */
        async paymentLinkStatus(token) {
            const body = await api(tronToken(token.link ?? token.manage)).postOrThrow('/v1/links/status', token);
            return {
                ...linkTerms(body),
                state: body.state,
                ...(body.link ? { link: body.link } : {}),
                ...(body.code ? { code: body.code } : {}),
                ...(body.final === undefined ? {} : { final: body.final }),
                ...(body.truncated === undefined ? {} : { truncated: body.truncated }),
                ...(body.paid === undefined ? {} : { paid: body.paid }),
                ...(body.payment ? { payment: linkPayment(body.payment) } : {}),
                ...(body.payments ? { payments: body.payments.map(linkPayment) } : {}),
                ...(Array.isArray(body.duplicates)
                    ? { duplicates: body.duplicates.map((d) => ({ ...linkPayment(d), refundNeeded: d.refund_needed !== false, ...refundStateOf(d) })) }
                    : {}),
                ...(body.complete === undefined ? {} : { complete: body.complete }),
                ...(body.subscribers
                    ? {
                        subscribers: body.subscribers.map((s) => ({
                            subscriptionId: s.subscription_id,
                            payer: s.payer,
                            state: s.state,
                            startedAt: s.started_at,
                            lastPeriod: s.last_period,
                            ...(typeof s.paid_count === 'number' ? { paidCount: s.paid_count } : {}),
                            ...(s.last_tx ? { lastTx: s.last_tx } : {}),
                            ...(s.next_attempt_at ? { nextAttemptAt: s.next_attempt_at } : {}),
                            ...(s.last_code ? { lastCode: s.last_code } : {}),
                            ...(s.network === 'base' || s.network === 'tron' ? { network: s.network } : {}),
                        })),
                    }
                    : {}),
                raw: body,
            };
        },
        /** "Collect now" for one subscriber of your subscription link. Same answers as `charge()`. */
        async collectPaymentLink(manage, subscriptionId) {
            return chargeAt('/v1/links/collect', { manage, subscription_id: subscriptionId }, tronToken(manage));
        },
        /** Stop collecting one subscriber (reversible with `collectPaymentLink`). Only the buyer can revoke on chain. */
        async stopPaymentLink(manage, subscriptionId) {
            const body = await api(tronToken(manage)).postOrThrow('/v1/links/stop', { manage, subscription_id: subscriptionId });
            return { subscriptionId: body.subscription_id, state: body.state };
        },
        /** Current state, read straight from the chain. Use it to reconcile after downtime. */
        async status(subscriptionRef) {
            if (tronToken(subscriptionRef)) {
                // Tron states periods as numbers (current_period, last_charged_period, next_charge_at unix seconds).
                const body = await tronPostOrThrow('/v1/subscriptions/status', { subscription: subscriptionRef });
                const current = typeof body.current_period === 'number' ? body.current_period : -1;
                const last = typeof body.last_charged_period === 'number' ? body.last_charged_period : -1;
                /* The answer has no start, but next_charge_at is start + (last + 1) * period, so the current period's bounds
                 * follow from the API's own numbers. Before the first period (current -1) there are none, as on Base. */
                const iso = (t) => new Date(t * 1000).toISOString();
                const period = typeof body.period === 'number' ? body.period : 0;
                const start = typeof body.next_charge_at === 'number' && period > 0 ? body.next_charge_at - (last + 1) * period : null;
                const bounds = start !== null && current >= 0 ? { periodStart: iso(start + current * period), periodEnd: iso(start + (current + 1) * period) } : { periodStart: null, periodEnd: null };
                return {
                    active: body.revoked !== true && body.ended !== true,
                    revoked: body.revoked === true,
                    expired: body.ended === true,
                    due: body.due === true,
                    chargedThisPeriod: current >= 0 && last >= current,
                    subscriptionId: body.subscription_id,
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
                };
            }
            const body = await postOrThrow('/v1/subscriptions/status', { subscription: subscriptionRef });
            return {
                active: body.active,
                revoked: body.revoked,
                expired: body.expired,
                due: body.due,
                chargedThisPeriod: body.charged_this_period,
                subscriptionId: body.subscription_id,
                periodIndex: body.period_index,
                periodStart: body.period_start,
                periodEnd: body.period_end,
                nextPeriodAt: body.next_period_at,
                allowanceUnlimited: body.allowance_unlimited,
                ...refEcho(body),
                network: networkOf(body, false),
                raw: body,
            };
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
        async recoverPayment(intent) {
            // Tron has one call for both: verify without a transaction id searches for the payment.
            if (tronToken(intent)) {
                const v = await client.verifyPayment(intent, '');
                if (v.valid)
                    return { found: true, txHash: v.txHash, valid: true, action: 'SUCCESS', amount: v.amount, ...merchantRefOf(v.raw), network: v.network, ...(v.txId ? { txId: v.txId } : {}), ...orderPayments(v.raw), raw: v.raw };
                // Settling is found, as Base answers it (PAYMENT_CONFIRMING: ask again); Tron names no transaction yet then.
                return { found: v.code === 'PAYMENT_CONFIRMING', valid: false, status: v.code, action: v.action, network: v.network, ...(v.status ? { orderStatus: v.status } : {}), ...paymentWindow(v.raw), raw: v.raw };
            }
            const { httpStatus, body } = await post('/v1/payments/recover', { intent });
            const status = (body.code ?? body.error ?? undefined);
            /* A payment that has not settled, and one that is still confirming, are both ANSWERS. Only a
             * broken request or a broken deployment throws. */
            if (httpStatus >= 400 && status !== 'PAYMENT_NOT_FOUND' && status !== 'PAYMENT_CONFIRMING') {
                throw new P2FluxError(status ?? 'INTERNAL_ERROR', ACTIONS[status ?? ''] ?? 'RETRY_LATER', body);
            }
            return {
                found: body.found === true,
                txHash: body.tx_hash,
                valid: body.valid === true,
                status,
                action: (status ? (ACTIONS[status] ?? 'RETRY_LATER') : 'SUCCESS'),
                amount: body.amount,
                asOfBlock: body.as_of_block,
                ...merchantRefOf(body),
                network: networkOf(body, false),
                ...txIdOf(body, networkOf(body, false)),
                ...orderPayments(body),
                raw: body,
            };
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
        async recoverCharge(subscriptionRef, periodIndex, hint) {
            // Tron: `status()` shows the last charged period, and a repeated charge() answers ALREADY_CHARGED.
            baseOnlyCall('recoverCharge', subscriptionRef);
            const payload = { subscription: subscriptionRef, period_index: periodIndex };
            const wire = {
                ...(hint?.attemptedAt === undefined ? {} : { attempted_at: hint.attemptedAt }),
                ...(hint?.block === undefined ? {} : { block: hint.block }),
            };
            if (Object.keys(wire).length > 0)
                payload.hint = wire;
            const { httpStatus, body } = await post('/v1/charges/recover', payload);
            const status = (body.code ?? body.error ?? undefined);
            /* A period that was never collected, and one still confirming, are both ANSWERS - the same
             * rule recoverPayment() follows. Only a broken request or a broken deployment throws. */
            if (httpStatus >= 400 && status !== 'PAYMENT_NOT_FOUND' && status !== 'PAYMENT_CONFIRMING') {
                throw new P2FluxError(status ?? 'INTERNAL_ERROR', ACTIONS[status ?? ''] ?? 'RETRY_LATER', body);
            }
            return {
                found: body.found === true,
                subscriptionId: body.subscription_id,
                periodIndex: body.period_index,
                txHash: body.tx_hash,
                blockNumber: body.block_number,
                payer: body.payer,
                recipient: body.recipient,
                netUnits: body.net_units,
                feeUnits: body.fee_units,
                networkFeeUnits: body.network_fee_units,
                amountUnits: body.amount_units,
                status,
                action: (status ? (ACTIONS[status] ?? 'RETRY_LATER') : 'SUCCESS'),
                asOfBlock: body.as_of_block,
                ...refEcho(body),
                raw: body,
            };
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
        async createAllowanceRestoreSession(subscriptionRef) {
            baseOnlyCall('createAllowanceRestoreSession', subscriptionRef);
            const body = await postOrThrow('/v1/allowances/restore/session', { subscription: subscriptionRef });
            return {
                approveToken: body.approve_token,
                expiresAt: body.expires_at,
                payer: body.payer,
                subscriptionId: body.subscription_id,
                raw: body,
            };
        },
        /**
         * Read an allowance-restore session back: what to approve, and who must approve it.
         *
         * Browser-side, like the other resolve calls. The transaction is the customer's own standard
         * ERC-20 `approve()`, and the spender comes from here rather than from anything the page was
         * opened with.
         */
        async resolveAllowanceRestore(approveToken, 
        /* With `payment_token` the response also carries a price and the two messages the customer
         * signs, and P2Flux sends the transaction. Without it, nothing changes: the customer's own
         * wallet sends the `approve()`. */
        gasPaymentMode) {
            baseOnlyCall('resolveAllowanceRestore', approveToken);
            const body = await postOrThrow('/v1/allowances/restore/resolve', {
                approve_token: approveToken,
                ...(gasPaymentMode === undefined ? {} : { gas_payment_mode: gasPaymentMode }),
            });
            return {
                chainId: body.chain_id,
                token: body.token,
                spender: body.spender,
                payer: body.payer,
                subscriptionId: body.subscription_id,
                requiredUnits: body.required_units,
                approveUnits: body.approve_units ?? null,
                expiresAt: body.expires_at,
                gasPaymentMode: (body.gas_payment_mode ?? 'native'),
                ...(body.sponsorship_quote === undefined
                    ? {}
                    : { sponsorshipQuote: networkFeeQuote(body.sponsorship_quote) }),
                raw: body,
            };
        },
        /**
         * A short-lived cancel token safe to hand to the customer's BROWSER (`#/cancel/<cancel_token>`).
         *
         * The `p2s2.` capability must never reach the customer's browser - it can charge them. This
         * token can only read the subscription and prepare its cancellation, and it expires on its own.
         */
        async createCancellationSession(subscriptionRef) {
            // Tron has no hosted cancel session: prepareSubscriptionCancellation gives the buyer's revoke call.
            baseOnlyCall('createCancellationSession', subscriptionRef);
            const body = await postOrThrow('/v1/subscriptions/revoke/session', { subscription: subscriptionRef });
            return {
                cancelToken: body.cancel_token,
                expiresAt: body.expires_at,
                subscriptionId: body.subscription_id,
                payer: body.payer,
                raw: body,
            };
        },
        /** Calldata that cancels this one subscription. Only the customer's wallet can send it. */
        async prepareSubscriptionCancellation(subscriptionRef) {
            if (tronToken(subscriptionRef)) {
                // Tron: the recurring contract's `revoke(auth)` call; `description` is its function signature.
                const body = await tronPostOrThrow('/v1/subscriptions/revoke/prepare', { subscription: subscriptionRef });
                return {
                    chainId: tokenPayload(subscriptionRef).chain,
                    to: body.contract,
                    data: body.data,
                    description: body.function,
                    payer: body.payer,
                    network: 'tron',
                };
            }
            const body = await postOrThrow('/v1/subscriptions/revoke/prepare', { subscription: subscriptionRef });
            return {
                chainId: body.chain_id,
                to: body.to,
                data: body.data,
                description: body.description,
                payer: body.payer,
            };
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
        async prepareRefund(original, amountUnits) {
            const tron = tronOriginal(original);
            const body = tron
                ? await tronPostOrThrow('/v1/refunds/prepare', { ...tronRefundBody(original), amount: amountUnits })
                : await postOrThrow('/v1/refunds/prepare', { ...refundBody(original), amount: amountUnits });
            const transfer = body.transfer;
            return {
                refundToken: body.refund_token,
                chainId: body.chain_id,
                token: body.token,
                merchant: body.merchant,
                payer: body.payer,
                originalAmount: body.original_amount,
                originalAmountUnits: body.original_amount_units,
                refundAmount: body.refund_amount,
                refundAmountUnits: body.refund_amount_units,
                expiresAt: body.expires_at,
                network: networkOf(body, tron),
                ...(transfer && typeof transfer === 'object'
                    ? { transfer: { from: transfer.from, contract: transfer.contract, function: transfer.function, to: transfer.to, amountUnits: transfer.amount_units } }
                    : {}),
                ...(typeof body.refunded_units === 'string' ? { refundedUnits: body.refunded_units } : {}),
                ...(typeof body.checkout_url === 'string' ? { checkoutUrl: body.checkout_url } : {}),
                ...(typeof body.refund_reference === 'string' ? { refundReference: body.refund_reference } : {}),
                raw: body,
            };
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
        async verifyRefund(original, amountUnits, refundTxHash) {
            const tron = tronOriginal(original);
            const { httpStatus, body } = tron
                ? await tronRequest('/v1/refunds/verify', { ...tronRefundBody(original), refund_amount: amountUnits, refund_tx_id: bareTx(refundTxHash) })
                : await post('/v1/refunds/verify', {
                    ...refundBody(original),
                    refund_amount: amountUnits,
                    // A Tron refund's id without 0x (a dual order's Tron payment refunded by reference): Base needs the 0x.
                    refund_tx_hash: 'refundReference' in original && /^[0-9a-fA-F]{64}$/.test(refundTxHash) ? `0x${refundTxHash}` : refundTxHash,
                });
            // Tron answers a refund still settling as `CONFIRMING`: the same state as Base's REFUND_CONFIRMING.
            const status = (tron && body.status === 'CONFIRMING' ? 'REFUND_CONFIRMING' : (body.status ?? body.error ?? 'INTERNAL_ERROR'));
            /* Confirming is not an error, whatever the HTTP status says. A merchant loop that had to
             * catch an exception to learn "wait a moment" is a loop that eventually refunds twice.
             *
             * The API answers 409 for this as of 2026-08-21, matching PAYMENT_CONFIRMING; it previously
             * answered 400. The check stays keyed on the CODE rather than the status so both answers
             * behave identically and an older deployment keeps working. */
            if (httpStatus >= 400 && status !== 'REFUND_CONFIRMING') {
                throw new P2FluxError(status, ACTIONS[status] ?? (tron ? body.action : undefined) ?? 'RETRY_LATER', body);
            }
            return {
                refunded: status === 'REFUNDED',
                confirming: status === 'REFUND_CONFIRMING',
                status,
                action: (body.action ?? ACTIONS[status] ?? 'RETRY_LATER'),
                /* The verify response names these `refund_*`. Reading `tx_hash`/`amount` here - the keys the
                 * CHARGE response uses - meant both were silently undefined on every successful refund. */
                txHash: (body.refund_tx_hash ?? (typeof body.refund_tx_id === 'string' ? `0x${body.refund_tx_id}` : undefined)),
                amount: body.refund_amount,
                ...refEcho(body),
                network: networkOf(body, tron),
                ...txIdOf(body, networkOf(body, tron), 'refund_tx_hash', 'refund_tx_id'),
                ...(typeof body.refunded_units === 'string' ? { refundedUnits: body.refunded_units } : {}),
                ...(body.refund_state === 'refunded' || body.refund_state === 'partially_refunded' ? { refundState: body.refund_state } : {}),
                ...(typeof body.refund_reference === 'string' ? { refundReference: body.refund_reference } : {}),
                raw: body,
            };
        },
        /** What a refund token authorizes, read back by the page that holds it. */
        async resolveRefund(refundToken) {
            const tron = tronToken(refundToken);
            const body = await api(tron).postOrThrow('/v1/refunds/resolve', { refund_token: refundToken });
            return {
                chainId: body.chain_id,
                token: body.token,
                merchant: body.merchant,
                payer: body.payer,
                amount: body.amount,
                amountUnits: body.amount_units,
                expiresAt: body.expires_at,
                ...(tron ? { network: 'tron' } : {}),
                raw: body,
            };
        },
        /**
         * What P2Flux did with the webhooks of one payment (`{ intent }`) or one payment link
         * (`{ manage }`): every event, every attempt's time, HTTP status (0 = no answer) and duration,
         * and when the next try is due. Kept 7 days; no bodies, no URLs.
         */
        async webhookDeliveries(token) {
            const body = await api(tronToken(token.intent ?? token.manage)).postOrThrow('/v1/webhooks/deliveries', token);
            return {
                events: (body.events ?? []).map((e) => ({
                    id: e.id,
                    type: e.type,
                    createdAt: e.created_at,
                    attempts: (e.attempts ?? []).map((a) => ({
                        at: a.at,
                        status: a.status,
                        durationMs: a.duration_ms,
                    })),
                    nextAt: (e.next_at ?? null),
                    outcome: e.outcome,
                })),
                raw: body,
            };
        },
        /**
         * "Retry now" for one webhook event that is still pending (see `webhookDeliveries`): P2Flux
         * sends it at once instead of at its next scheduled try. At most 3 times per event per hour.
         */
        async redeliverWebhook(token, eventId) {
            return api(tronToken(token.intent ?? token.manage)).postOrThrow('/v1/webhooks/redeliver', { ...token, event_id: eventId });
        },
        /**
         * Calldata that removes the token allowance entirely - stops every P2Flux subscription.
         * `contractVersion: 2` removes the allowance given to RecurringV2 instead (v2 subscriptions).
         */
        async prepareAllowanceRevocation(options = {}) {
            const body = await postOrThrow('/v1/allowances/revoke/prepare', options.contractVersion === undefined ? {} : { contract_version: options.contractVersion });
            return {
                chainId: body.chain_id,
                to: body.to,
                data: body.data,
                description: body.description,
                ...v2Echo(body),
                ...(typeof body.spender === 'string' ? { spender: body.spender } : {}),
            };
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
        async handleNotification(notification, expect) {
            if (!expect || (!expect.reference && !expect.linkId))
                throw new TypeError('handleNotification needs expect.reference or expect.linkId');
            // A malformed id would match too much ("0x" is a prefix of every reference).
            if (expect.reference && !/^0x[0-9a-fA-F]{64}$/.test(expect.reference))
                throw new TypeError('expect.reference must be the 32-byte reference from createPayment');
            if (expect.linkId && !/^0x[0-9a-fA-F]{32}$/.test(expect.linkId))
                throw new TypeError('expect.linkId must be the 16-byte link id');
            if (expect.signature != null) {
                if (typeof notification !== 'string')
                    throw new TypeError('expect.signature needs the raw body as a string');
                try {
                    await client.verifyWebhook(notification, expect.signature, expect);
                }
                catch (err) {
                    if (err instanceof P2FluxError && err.action === 'INVALID_REQUEST')
                        return { confirmed: false, eventId: '', type: '', reason: err.status };
                    throw err;
                }
            }
            let event;
            try {
                event = typeof notification === 'string' ? JSON.parse(notification) : notification;
            }
            catch {
                return { confirmed: false, eventId: '', type: '', reason: 'MALFORMED' };
            }
            const eventId = typeof event?.id === 'string' ? event.id : '';
            const type = typeof event?.type === 'string' ? event.type : '';
            const data = (event?.data && typeof event.data === 'object' ? event.data : {});
            const no = (reason, extra = {}) => ({ confirmed: false, eventId, type, reason, ...extra });
            const lower = (v) => (typeof v === 'string' ? v.toLowerCase() : '');
            const ours = (reference) => {
                const ref = lower(reference);
                return /^0x[0-9a-f]{64}$/.test(ref) && (expect.reference ? ref === lower(expect.reference) : ref.startsWith(lower(expect.linkId)));
            };
            // An answer about the request (a bad intent, an unknown link) is a verdict; the API being unreachable is not.
            const asked = async (work) => {
                try {
                    return await work();
                }
                catch (err) {
                    if (err instanceof P2FluxError && err.action === 'INVALID_REQUEST')
                        return no(err.status);
                    throw err;
                }
            };
            /*
             * `payment.paid` for a payment link's payment on the link's OTHER network: a Base link with `tronRecipient` paid
             * on Tron, or a Tron link with a Base wallet paid on Base. These events name no intent (core b03749d
             * services/webhooks.ts, e209537 apps/api-tron/src/webhooks.ts), so there is nothing to verify the transaction
             * against. An invoice (`once`) is confirmed from the link's manage view instead: both APIs show there only its one
             * decided payment, final on either network. A reusable link's view lists the other network's payments without
             * saying whether they are final, so that is not proof: NEEDS_LINK_STATUS.
             */
            const linkLeg = async (tx) => {
                const reference = lower(data.reference);
                if (!expect.linkId || lower(data.link_id) !== lower(expect.linkId) || !/^0x[0-9a-f]{64}$/.test(reference))
                    return no('NOT_YOUR_ORDER');
                const needs = (why) => no('NEEDS_LINK_STATUS', { detail: `${why} Answer 2xx and reconcile with paymentLinkStatus({ manage }); this event names no intent to verify.` });
                if (!expect.manage)
                    return needs("A payment on the link's other network: pass the link's manage token as expect.manage.");
                const status = await asked(() => client.paymentLinkStatus({ manage: expect.manage }));
                if ('confirmed' in status)
                    return status;
                if (lower(status.id) !== lower(expect.linkId))
                    return no('NOT_YOUR_ORDER');
                const eventNetwork = data.network === 'tron' ? 'tron' : 'base';
                if (eventNetwork === status.network || status.kind !== 'once')
                    return needs('Only an invoice link paid on its other network can be confirmed from the link view.');
                // Announced only once decided: not paid in the view yet is a moment's lag - thrown, so it comes again.
                if (status.paid !== true || !status.payment)
                    throw new P2FluxError('PAYMENT_NOT_FOUND', 'RETRY_LATER', status.raw);
                const hash = (id) => (typeof id === 'string' ? `0x${bareTx(id).toLowerCase()}` : '');
                const payment = status.payment;
                if (hash(payment.txHash) !== hash(tx) || lower(payment.reference) !== reference)
                    return no('NOT_YOUR_ORDER');
                return {
                    confirmed: true,
                    eventId,
                    type,
                    dedupeKey: `${reference}:${hash(tx)}`,
                    linkPayment: { ...payment, network: eventNetwork },
                    ...(status.merchantRef ? { merchantRef: status.merchantRef } : {}),
                    ...(status.merchantRefVerified !== undefined ? { merchantRefVerified: status.merchantRefVerified } : {}),
                };
            };
            if (type === 'payment.paid') {
                // A Tron payment names its transaction `tx_id`.
                const tx = data.tx_hash ?? data.tx_id;
                if (typeof data.intent !== 'string' && typeof tx === 'string' && typeof data.link_id === 'string')
                    return linkLeg(tx);
                if (typeof data.intent !== 'string' || typeof tx !== 'string')
                    return no('MALFORMED');
                /* A Tron link's payment has a random reference: the link id is inside its intent (`link`). Read here (not
                 * trusted) and trusted below only once the Tron API verified that intent, which checks the intent's MAC. */
                const intent = data.intent;
                const tronLink = !expect.reference && tronToken(intent);
                const reference = lower(intentReference(intent));
                const mine = (ref) => tronLink ? /^0x[0-9a-f]{64}$/.test(reference) && lower(ref) === reference && lower(tokenPayload(intent).link) === lower(expect.linkId) : ours(ref);
                // Read (not trusted) locally: an intent for another order is refused without spending an API call.
                if (!mine(data.reference) || !mine(reference))
                    return no('NOT_YOUR_ORDER');
                const verdict = await asked(() => client.verifyPayment(data.intent, tx));
                if ('confirmed' in verdict)
                    return verdict;
                if (!verdict.valid) {
                    // Not final yet (still confirming, RPC trouble): throw, so the endpoint answers 5xx and it comes again.
                    if (verdict.action === 'WAIT' || verdict.action === 'RETRY_LATER')
                        throw new P2FluxError(verdict.code, verdict.action, verdict.raw);
                    return no(verdict.code, { payment: verdict });
                }
                // The reference that counts is the API's, from the verdict - not the one in the notification.
                if (!mine(verdict.reference))
                    return no('NOT_YOUR_ORDER', { payment: verdict });
                return {
                    confirmed: true,
                    eventId,
                    type,
                    dedupeKey: `${lower(verdict.reference)}:${lower(verdict.txHash)}`,
                    payment: verdict,
                    ...(verdict.merchantRef ? { merchantRef: verdict.merchantRef } : {}),
                    ...(verdict.merchantRefVerified !== undefined ? { merchantRefVerified: verdict.merchantRefVerified } : {}),
                    ...(verdict.referenceSalt ? { referenceSalt: verdict.referenceSalt } : {}),
                };
            }
            if (type === 'subscription.charged' || type === 'subscription.updated' || type === 'subscription.held') {
                /* Only payment links' subscription events are answered here. A direct Tron subscription also announces
                 * period 0 as `subscription.charged` (no link_id): nothing to confirm - use status() / charge(). */
                if (typeof data.link_id !== 'string')
                    return no('UNKNOWN_EVENT');
                if (!expect.manage || !expect.linkId)
                    throw new TypeError('subscription events need expect.linkId and expect.manage (the link\'s manage token)');
                if (lower(data.link_id) !== lower(expect.linkId))
                    return no('NOT_YOUR_ORDER');
                const period = data.period_index;
                if (type === 'subscription.charged' && !(typeof period === 'number' && Number.isSafeInteger(period) && period >= 0))
                    return no('MALFORMED');
                const status = await asked(() => client.paymentLinkStatus({ manage: expect.manage }));
                if ('confirmed' in status)
                    return status;
                if (lower(status.id) !== lower(expect.linkId))
                    return no('NOT_YOUR_ORDER');
                const subscriber = status.subscribers?.find((s) => lower(s.subscriptionId) === lower(data.subscription_id));
                if (!subscriber)
                    return no('NOT_FOUND');
                if (type === 'subscription.updated')
                    return { confirmed: true, eventId, type, subscriber };
                /* Tron: this period's renewal is on hold (`reason` NETWORK_FEE_HIGH, ...), nothing was sent. The subscriber is
                 * the API's; the reason is the event's own word, a hint to show, never a reason to stop billing. */
                if (type === 'subscription.held')
                    return { confirmed: true, eventId, type, subscriber, ...(typeof data.reason === 'string' ? { heldReason: data.reason } : {}) };
                /* Only the subscriber's latest collected period: an older one (or one skipped and never paid) is
                 * not something to grant now - a newer charge event covers the subscription. */
                if (period !== subscriber.lastPeriod)
                    return no(period < subscriber.lastPeriod ? 'NOT_CURRENT' : 'NOT_CHARGED', { subscriber });
                return { confirmed: true, eventId, type, dedupeKey: `${lower(subscriber.subscriptionId)}:${subscriber.lastPeriod}`, subscriber };
            }
            /*
             * `payment.duplicate` (opt-in `notifyDuplicates`): another final payment of an order that is already paid. NEVER a
             * payment: never confirmed, nothing to fulfil. For an intent the API is asked again (recoverPayment) and the
             * duplicate is returned only when its answer lists that same transaction - money to refund by its refund
             * reference. A link's duplicate is a hint (its view has no duplicates list): reconcile with paymentLinkStatus.
             */
            if (type === 'payment.duplicate') {
                const tx = data.tx_hash ?? data.tx_id;
                if (typeof data.intent === 'string' && typeof tx === 'string') {
                    const intent = data.intent;
                    if (!ours(data.reference) || !ours(intentReference(intent)))
                        return no('NOT_YOUR_ORDER');
                    const recovered = await asked(() => client.recoverPayment(intent));
                    if ('confirmed' in recovered)
                        return recovered;
                    const duplicate = recovered.duplicates?.find((d) => sameTx(d.txId, tx));
                    if (duplicate)
                        return no('DUPLICATE_PAYMENT', { duplicate });
                    // The other network could not be read just now: thrown, so the endpoint answers 5xx and it comes again.
                    if (recovered.duplicatesIncomplete)
                        throw new P2FluxError('RPC_ERROR', 'RETRY_LATER', recovered.raw);
                    return no('NOT_FOUND');
                }
                if (typeof data.link_id === 'string' && typeof tx === 'string') {
                    if (!expect.linkId || lower(data.link_id) !== lower(expect.linkId))
                        return no('NOT_YOUR_ORDER');
                    return no('DUPLICATE_PAYMENT', { detail: 'A second payment through your link: never fulfil for it. Answer 2xx: it is money to refund (the event names its network, transaction and refund_reference); reconcile with paymentLinkStatus({ manage }).' });
                }
                return no('MALFORMED');
            }
            return no('UNKNOWN_EVENT');
        },
    };
    return client;
}
