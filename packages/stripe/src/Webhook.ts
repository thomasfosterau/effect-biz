/**
 * Stripe webhook verification and the event vocabulary a billing system acts
 * on.
 *
 * {@link verify} is the default verifier (WebCrypto, no SDK, no Node API). Its
 * JSDoc carries the verification notes a handler must follow, where they reach
 * the published declarations: pass the raw body bytes, answer every refusal
 * with a bare 400, the tolerance window, and the SDK-based verifier as the
 * alternative. It also has a sketch of a handler;
 * `packages/stripe/examples/webhooks.ts` in the repository
 * (https://github.com/thomasfosterau/effect-biz) is the full version.
 *
 * An event type the system does not act on should still be verified and
 * acknowledged: {@link isHandledEventType} and {@link decodeHandledEvent}
 * narrow the envelope to the handled types ({@link handledEventTypes}) with
 * lenient decoders that read only the fields a handler needs.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Hex from "effect/encoding/Hex";
import type Stripe from "stripe";
import { SignatureVerificationError } from "@thomasfosterau/effect-biz/Payments";
import { omitUndefined } from "@thomasfosterau/effect-biz/PaymentsInternal";
import {
  anyMatches,
  type ParsedSignature,
  parseSignatureHeader,
  signatureDigest,
  toBytes,
} from "./internal/signature.js";

// ---------------------------------------------------------------------------
// WebCrypto verifier (the default)
// ---------------------------------------------------------------------------

/**
 * The header Stripe signs every delivery with, lower-cased as `Headers.get`
 * accepts it.
 */
export const SIGNATURE_HEADER = "stripe-signature";

/** The input to {@link verifySignature} and {@link verify}. */
export interface VerifyOptions {
  /**
   * The raw request body exactly as received — a string, or its bytes. A
   * re-serialised parsed object does not reproduce the signed bytes.
   */
  readonly payload: string | Uint8Array;
  /**
   * The `Stripe-Signature` header value. Omit it when the request carried
   * none (which is refused as malformed): a web `Headers.get` answers `null`
   * for an absent header, so spread `{ header }` only when it is a string.
   */
  readonly header?: string;
  /** The webhook endpoint's signing secret (`whsec_…`). */
  readonly secret: Redacted.Redacted;
  /**
   * How far the signing time may be from now, either side, in seconds
   * (default {@link DEFAULT_TOLERANCE}). A future-dated timestamp is refused
   * just like a stale one. `0` means "the same second". There is no way to
   * disable the check here.
   */
  readonly tolerance?: number;
}

const refuse = (message: string, header?: string) =>
  new SignatureVerificationError({ message, header: Option.fromNullishOr(header) });

/** `message` of a refusal for a missing header, or one without a `t=` and a `v1=`. */
export const MALFORMED_HEADER_MESSAGE = "Missing or malformed Stripe-Signature header";
/** `message` of a refusal for a signing time outside the tolerance window. */
export const OUTSIDE_TOLERANCE_MESSAGE = "Webhook timestamp is outside the tolerance window";
/** `message` of a refusal where no `v1` signature matches the payload. */
export const SIGNATURE_MISMATCH_MESSAGE = "No signature matches the payload";
/**
 * `message` of a refusal because the signature could not be computed: an
 * empty secret, or a runtime whose crypto rejects the HMAC.
 */
export const SIGNATURE_UNAVAILABLE_MESSAGE = "Could not compute the webhook signature";
/** `message` of a refusal because the configured tolerance is not a usable number. */
export const INVALID_TOLERANCE_MESSAGE =
  "Webhook tolerance must be a finite, non-negative number of seconds";

/**
 * `message` of a refusal by the SDK-based verifier for any reason but a
 * signature mismatch: a signed body that is not JSON or is a thin event
 * notification, or {@link constructEvent} on a runtime whose crypto is
 * asynchronous only (use {@link constructEventAsync} there).
 */
export const SDK_REFUSED_MESSAGE = "The Stripe SDK could not construct the event";

/**
 * Parse `header` and check its signing time against the tolerance window: the
 * half of verification that {@link verifySignature} and the SDK-based verifier
 * share. `"unchecked"` skips the window and nothing else.
 */
const checkHeader = Effect.fnUntraced(function* (
  tolerance: number | "unchecked",
  header?: string,
): Effect.fn.Return<ParsedSignature, SignatureVerificationError> {
  // Fail closed: a NaN tolerance would otherwise make every timestamp pass.
  if (tolerance !== "unchecked" && (!Number.isFinite(tolerance) || tolerance < 0)) {
    return yield* refuse(INVALID_TOLERANCE_MESSAGE, header);
  }
  const parsed = header === undefined ? Option.none() : parseSignatureHeader(header);
  if (Option.isNone(parsed)) return yield* refuse(MALFORMED_HEADER_MESSAGE, header);
  if (tolerance === "unchecked") return parsed.value;

  const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);

  return Math.abs(now - parsed.value.timestamp) > tolerance
    ? yield* refuse(OUTSIDE_TOLERANCE_MESSAGE, header)
    : parsed.value;
});

/**
 * Verify a delivery's `Stripe-Signature` with WebCrypto, without decoding it.
 *
 * Succeeds with `void` when some `v1` digest in the header is the
 * HMAC-SHA256 of `${t}.${payload}` under `secret` and `t` is within
 * `tolerance` seconds of `Clock`'s now; otherwise fails with
 * {@link SignatureVerificationError}. Use {@link verify} to verify and decode
 * in one step.
 *
 * The same delivery verifies every time it arrives within the window: see
 * {@link verify} on deduplicating by event id.
 */
export const verifySignature = (
  options: VerifyOptions,
): Effect.Effect<void, SignatureVerificationError> =>
  Effect.gen(function* () {
    const { header } = options;
    const { timestamp, candidates } = yield* checkHeader(
      options.tolerance ?? DEFAULT_TOLERANCE,
      header,
    );
    const expected = yield* signatureDigest(
      options.secret,
      timestamp,
      toBytes(options.payload),
      () => refuse(SIGNATURE_UNAVAILABLE_MESSAGE, header),
    );
    return yield* anyMatches(expected, candidates)
      ? Effect.void
      : refuse(SIGNATURE_MISMATCH_MESSAGE, header);
  });

/**
 * Verify a delivery with WebCrypto, then decode its event envelope — the
 * default webhook verifier.
 *
 * It checks the `Stripe-Signature` header with `crypto.subtle`
 * (HMAC-SHA256), compares digests in constant time, enforces a tolerance
 * window around the signing time (±{@link DEFAULT_TOLERANCE} s unless
 * configured; see {@link VerifyOptions.tolerance}), and only then decodes the
 * event envelope. It needs neither the `stripe` SDK nor any Node API, so it
 * runs unchanged in a Cloudflare Worker, and it reads "now" from Effect's
 * `Clock`, so tests drive it with `TestClock`. Nothing is decoded until the
 * signature verifies. A signed body that is not a JSON event envelope fails
 * with `Schema.SchemaError` rather than throwing.
 *
 * **Pass the raw body.** Stripe sends
 * `Stripe-Signature: t=<unix>,v1=<hex>[,v1=<hex>…]`, and `v1` is HMAC-SHA256
 * with the endpoint's signing secret over `${t}.${rawBody}`. The signature is
 * over the **raw** body bytes, so pass the request body exactly as received —
 * canonically its bytes, `new Uint8Array(await request.arrayBuffer())`, and
 * never a re-serialised parsed object. `await request.text()` is a lossy
 * convenience: it strips a byte-order mark and replaces invalid UTF-8, so a
 * body that has either will not verify. Several `v1` values appear during a
 * secret rotation; every one is compared.
 *
 * **Answer every refusal with a bare 400.** Every refusal is a
 * {@link SignatureVerificationError} whose `message` is one of a fixed set of
 * exported constants (malformed header, timestamp outside the window, no
 * matching signature, an unusable tolerance, a signature that could not be
 * computed). The signing secret is taken as a `Redacted` and never reaches an
 * error; the payload is not copied into the error either. Telling a caller
 * which check failed helps forge the next attempt.
 *
 * **Act on each event id once.** A valid delivery can arrive more than once:
 * Stripe re-sends an event it got no 2xx for (and may send one twice anyway),
 * and anyone who captured a delivery can replay it until its signing time
 * leaves the tolerance window. Every copy verifies, so act on the event with
 * `WebhookInbox.once` of `@thomasfosterau/effect-biz/WebhookInbox`, which
 * records `event.id` in the same transaction as the handler's writes and does
 * nothing for an id already recorded.
 *
 * Stripe treats every non-2xx answer as a failed delivery and retries it for
 * a limited period (see https://docs.stripe.com/webhooks), so the status
 * mostly tells the operator which side is at fault: a 400 for a bad delivery,
 * a 500 for a handled event that fails to decode (breakage on this side, say a
 * field moved in a new API version). Acknowledge the event types the system
 * does not act on with a 2xx. A fix that ships after the retries stop needs
 * the event resent from the Dashboard.
 *
 * **The SDK-based verifier stays available** as {@link constructEvent} /
 * {@link constructEventAsync} (and the `generateTestHeaderString*` helpers).
 * Those need an SDK client you build ({@link StripeService}) and the
 * optional `stripe` peer installed; this package never loads the SDK itself.
 *
 * A sketch of a handler: answer every refusal with a bare 400, acknowledge
 * the event types it does not act on, and answer a handled event that fails
 * to decode with a 500.
 *
 * @example
 * ```typescript
 * import { Effect, Option, Redacted, Schema } from "effect";
 * import * as WebhookInbox from "@thomasfosterau/effect-biz/WebhookInbox";
 * import * as Webhook from "@thomasfosterau/effect-biz-stripe/Webhook";
 *
 * class UnreadableBodyError extends Schema.TaggedError<UnreadableBodyError, { readonly brand: unique symbol }>()(
 *   "UnreadableBodyError",
 *   {},
 * ) {}
 *
 * // `event.type` narrows `event.data.object`.
 * const act = (event: Webhook.HandledEvent) => Effect.logInfo(`Handling ${event.type}`);
 *
 * const status = (code: number) => Effect.succeed(new Response(null, { status: code }));
 *
 * const handle = Effect.fn("handleStripeWebhook")(
 *   function* (request: Request, secret: Redacted.Redacted<string>) {
 *     const payload = new Uint8Array(
 *       yield* Effect.tryPromise({
 *         try: () => request.arrayBuffer(),
 *         catch: () => new UnreadableBodyError(),
 *       }),
 *     );
 *     const signature = request.headers.get(Webhook.SIGNATURE_HEADER);
 *     const event = yield* signature === null
 *       ? Webhook.verify({ payload, secret })
 *       : Webhook.verify({ payload, secret, header: signature });
 *     return yield* Webhook.decodeHandledEvent(event).pipe(
 *       Effect.flatMap(
 *         Option.match({
 *           // Acknowledge every other type: refusing it makes Stripe retry it.
 *           onNone: () => Effect.void,
 *           // The same delivery can arrive twice: act on it once.
 *           onSome: (handled) =>
 *             WebhookInbox.once({ provider: "stripe", eventId: event.id }, act(handled)),
 *         }),
 *       ),
 *       Effect.andThen(status(200)),
 *       // Breakage on this side: log the id and type, never the payload.
 *       Effect.catchTag("SchemaError", () =>
 *         Effect.logError("Handled Stripe event failed to decode").pipe(
 *           Effect.annotateLogs({ id: event.id, type: event.type }),
 *           Effect.andThen(status(500)),
 *         ),
 *       ),
 *     );
 *   },
 *   Effect.catchTags({
 *     SignatureVerificationError: () => status(400), // bare: never say which check failed
 *     SchemaError: () => status(400), // signed, but not an event envelope
 *     UnreadableBodyError: () => status(400),
 *     ConcurrencyConflict: () => status(500), // not acted on: have it sent again
 *     Unavailable: () => status(500),
 *   }),
 * );
 * ```
 */
export const verify = (
  options: VerifyOptions,
): Effect.Effect<WebhookEvent, SignatureVerificationError | Schema.SchemaError> =>
  // The decode is built only once verification has succeeded: nothing touches
  // an unverified body.
  Effect.andThen(verifySignature(options), () => decodeEvent(options.payload));

/**
 * Build a `Stripe-Signature` header for `payload` the way Stripe signs it
 * (WebCrypto, no SDK) — for testing a webhook handler. The timestamp defaults
 * to `Clock`'s now.
 *
 * For tests and tooling only — never call it in a request handler: a server
 * that signs is a server that can forge its own deliveries.
 */
export const signatureHeader = (options: {
  readonly payload: string | Uint8Array;
  readonly secret: Redacted.Redacted;
  /** The signing time in UNIX seconds (default: now). */
  readonly timestamp?: number;
}): Effect.Effect<string, SignatureVerificationError> =>
  Effect.gen(function* () {
    const timestamp = options.timestamp ?? Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const digest = yield* signatureDigest(options.secret, timestamp, toBytes(options.payload), () =>
      refuse(SIGNATURE_UNAVAILABLE_MESSAGE),
    );

    return `t=${timestamp},v1=${Hex.encode(digest)}`;
  });

// ---------------------------------------------------------------------------
// The event vocabulary
// ---------------------------------------------------------------------------

/** An optional, nullable field: Stripe sends `null` for an unset value. */
const Maybe = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema));

/**
 * The event envelope common to every Stripe event.
 *
 * `data.object` stays untyped JSON (`Schema.Json`): its shape depends on the event type,
 * and an event type nobody handles must never fail to decode. Unknown fields
 * are ignored.
 */
export const WebhookEvent = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  created: Schema.optional(Schema.Int),
  livemode: Schema.optional(Schema.Boolean),
  api_version: Maybe(Schema.String),
  data: Schema.Struct({ object: Schema.Json }),
});

/** A decoded {@link WebhookEvent} envelope. */
export type WebhookEvent = typeof WebhookEvent.Type;

const decodeEventJson = Schema.decodeUnknownEffect(Schema.fromJsonString(WebhookEvent));

/**
 * Decode an event envelope from the raw body (a JSON string, or its UTF-8
 * bytes). Fails with `Schema.SchemaError` — never throws — on a body that is
 * not JSON or not an envelope. {@link verify} calls this after verification;
 * call it directly only on a payload already verified.
 */
export const decodeEvent = (
  payload: string | Uint8Array,
): Effect.Effect<WebhookEvent, Schema.SchemaError> =>
  decodeEventJson(Predicate.isString(payload) ? payload : new TextDecoder().decode(payload));

/**
 * The event types a subscription billing system acts on:
 *
 * - `checkout.session.completed` — the customer finished paying; the session
 *   carries the customer and the subscription it created.
 * - `customer.subscription.{created,updated,deleted}` — every subsequent
 *   subscription state change.
 * - `invoice.payment_failed` — dunning started.
 *
 * Any other type should still be verified and acknowledged: an endpoint that
 * refuses an event type it does not handle makes Stripe retry it.
 */
export const handledEventTypes = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.payment_failed",
] as const;

/** One of {@link handledEventTypes}. */
export type HandledEventType = (typeof handledEventTypes)[number];

/** Whether an event type is one of {@link handledEventTypes}. */
export const isHandledEventType = (type: string): type is HandledEventType =>
  Array.some(handledEventTypes, (handled) => handled === type);

const Metadata = Maybe(Schema.Record(Schema.String, Schema.String));

/**
 * The `checkout.session` fields a completion handler reads. The ids are
 * optional because Stripe omits them for modes that do not create one (a
 * `payment`-mode session has no subscription).
 */
export const CheckoutSessionObject = Schema.Struct({
  id: Schema.String,
  mode: Maybe(Schema.String),
  customer: Maybe(Schema.String),
  subscription: Maybe(Schema.String),
  client_reference_id: Maybe(Schema.String),
  metadata: Metadata,
});

/** A decoded {@link CheckoutSessionObject}. */
export type CheckoutSessionObject = typeof CheckoutSessionObject.Type;

/**
 * The `subscription` fields a state-change handler reads. `status` is any
 * string, so a status Stripe adds later still decodes; match it against the
 * core's `KnownSubscriptionStatus` where a closed set is wanted.
 * `current_period_end` is read both at the top level and per item (Stripe
 * moved it onto the item in later API versions).
 */
export const SubscriptionObject = Schema.Struct({
  id: Schema.String,
  customer: Schema.String,
  status: Schema.String,
  // oxlint-disable-next-line effect/require-is-prefix-for-boolean-schema-field -- Stripe's own field name
  cancel_at_period_end: Schema.Boolean,
  current_period_end: Maybe(Schema.Int),
  metadata: Metadata,
  items: Schema.Struct({
    data: Schema.Array(
      Schema.Struct({
        current_period_end: Maybe(Schema.Int),
        price: Schema.Struct({ id: Schema.String }),
      }),
    ),
  }),
});

/** A decoded {@link SubscriptionObject}. */
export type SubscriptionObject = typeof SubscriptionObject.Type;

/**
 * The `invoice` fields a dunning handler reads: who to tell.
 *
 * The subscription is decoded from both places Stripe has put it: the
 * top-level `subscription` (API versions up to `2025-02-24.acacia`, an
 * account's older pin) and `parent.subscription_details.subscription` (from
 * `2025-03-31.basil`, which removed the top-level field). Read it with
 * {@link invoiceSubscription}, which prefers the newer location.
 */
export const InvoiceObject = Schema.Struct({
  id: Maybe(Schema.String),
  customer: Maybe(Schema.String),
  subscription: Maybe(Schema.String),
  parent: Maybe(
    Schema.Struct({
      subscription_details: Maybe(Schema.Struct({ subscription: Maybe(Schema.String) })),
    }),
  ),
});

/** A decoded {@link InvoiceObject}. */
export type InvoiceObject = typeof InvoiceObject.Type;

/**
 * The subscription an invoice bills, wherever the event's API version put it:
 * `parent.subscription_details.subscription` when present, else the legacy
 * top-level `subscription`; `none` for an invoice outside any subscription.
 */
export const invoiceSubscription = (invoice: InvoiceObject): Option.Option<string> =>
  Option.orElse(Option.fromNullishOr(invoice.parent?.subscription_details?.subscription), () =>
    Option.fromNullishOr(invoice.subscription),
  );

const eventOf = <T extends Schema.Top, O extends Schema.Top>(type: T, object: O) =>
  Schema.Struct({ id: Schema.String, type, data: Schema.Struct({ object }) });

/**
 * A handled event, discriminated on `type`, with `data.object` decoded by the
 * schema for that type.
 */
export const HandledEvent = Schema.Union([
  eventOf(Schema.Literal("checkout.session.completed"), CheckoutSessionObject),
  eventOf(
    Schema.Literals([
      "customer.subscription.created",
      "customer.subscription.updated",
      "customer.subscription.deleted",
    ]),
    SubscriptionObject,
  ),
  eventOf(Schema.Literal("invoice.payment_failed"), InvoiceObject),
]);

/** A decoded {@link HandledEvent}. */
export type HandledEvent = typeof HandledEvent.Type;

const decodeHandled = Schema.decodeUnknownEffect(HandledEvent);

/**
 * Narrow a verified envelope to a {@link HandledEvent}: `none` for an event
 * type outside {@link handledEventTypes} (acknowledge it and move on), or the
 * event with its object decoded. A handled type whose object lacks a field
 * the handler needs fails with `Schema.SchemaError`.
 */
export const decodeHandledEvent = (
  event: WebhookEvent,
): Effect.Effect<Option.Option<HandledEvent>, Schema.SchemaError> =>
  isHandledEventType(event.type) ? Effect.asSome(decodeHandled(event)) : Effect.succeedNone;

const decodeCheckoutSessionObject = Schema.decodeUnknownEffect(CheckoutSessionObject);
const decodeSubscriptionObject = Schema.decodeUnknownEffect(SubscriptionObject);
const decodeInvoiceObject = Schema.decodeUnknownEffect(InvoiceObject);

/** Decode a `checkout.session.completed` event's `data.object`. */
export const decodeCheckoutSession = (
  object: Schema.Json,
): Effect.Effect<CheckoutSessionObject, Schema.SchemaError> => decodeCheckoutSessionObject(object);

/** Decode a `customer.subscription.*` event's `data.object`. */
export const decodeSubscription = (
  object: Schema.Json,
): Effect.Effect<SubscriptionObject, Schema.SchemaError> => decodeSubscriptionObject(object);

/** Decode an `invoice.payment_failed` event's `data.object`. */
export const decodeInvoice = (
  object: Schema.Json,
): Effect.Effect<InvoiceObject, Schema.SchemaError> => decodeInvoiceObject(object);

// ---------------------------------------------------------------------------
// SDK-based verifier (optional: needs an SDK client and the `stripe` peer)
// ---------------------------------------------------------------------------

/**
 * The official `stripe` SDK client the SDK-based verifier
 * ({@link constructEvent}, {@link constructEventAsync} and the
 * `generateTestHeaderString*` helpers) runs on. This package never builds or
 * loads one: provide your own, `Layer.succeed(StripeService, new Stripe(key))`
 * (the verifier reads only `stripe.webhooks`, which signs and checks with the
 * endpoint secret, never the API key). The `stripe` peer is optional, and
 * this module imports only its types.
 */
export class StripeService extends Context.Service<StripeService, Stripe>()(
  "@effect-biz/stripe/StripeService",
) {}

/** A payload the SDK takes as text: a `Buffer` is read as UTF-8. */
const payloadText = (payload: string | Buffer): string =>
  Predicate.isString(payload) ? payload : payload.toString("utf8");

/**
 * The refusal for whatever the SDK threw. Neither its message nor its payload
 * is kept: a JSON parse failure quotes the body.
 */
const sdkRefusal = (cause: unknown, header: string): SignatureVerificationError =>
  refuse(
    Predicate.hasProperty(cause, "type") && cause.type === "StripeSignatureVerificationError"
      ? SIGNATURE_MISMATCH_MESSAGE
      : SDK_REFUSED_MESSAGE,
    header,
  );

/**
 * The header as the SDK should read it. Rebuilt from what {@link checkHeader}
 * parsed, so that the timestamp the SDK authenticates is the one checked
 * against the window: the SDK's own parser reads a repeated or malformed `t=`
 * differently.
 */
const sdkHeader = ({ timestamp, candidates }: ParsedSignature): string =>
  Array.join([`t=${timestamp}`, ...Array.map(candidates, (candidate) => `v1=${candidate}`)], ",");

/**
 * Check everything the SDK is not asked to, and answer the header to hand it.
 * A blank secret is refused here because the SDK reports it as a mismatch.
 */
const prepareForSdk = Effect.fnUntraced(function* (
  signature: string,
  secret: Redacted.Redacted,
  tolerance: number | "unchecked",
) {
  const parsed = yield* checkHeader(tolerance, signature);

  return Redacted.value(secret).trim() === ""
    ? yield* refuse(SIGNATURE_UNAVAILABLE_MESSAGE, signature)
    : sdkHeader(parsed);
});

/** The SDK reads `0` as "no timestamp check"; {@link checkHeader} has made it. */
const SDK_UNCHECKED = 0;

/**
 * Construct an Event from a webhook payload and signature with the SDK's
 * verifier — the optional alternative to {@link verify}, needing
 * {@link StripeService} (an SDK client you build) and the `stripe` peer.
 *
 * This function verifies the webhook signature and returns the parsed Event object.
 * It uses the Stripe SDK's `constructEvent` method for synchronous verification.
 *
 * @param payload - The raw request body as a string or Buffer
 * @param signature - The Stripe-Signature header value
 * @param secret - The webhook endpoint secret (starts with `whsec_`)
 * @param tolerance - How far the signing time may be from now, either side, in
 *   seconds (default: 300), read as {@link verify} reads it. `"unchecked"`
 *   skips the timestamp check, which accepts a captured delivery forever: use
 *   it only to process stored deliveries offline.
 * @returns Effect that resolves to the verified Event object
 *
 * @example
 * ```typescript
 * import { Effect, Layer, Redacted } from "effect";
 * import Stripe from "stripe";
 * import * as Webhook from "@thomasfosterau/effect-biz-stripe/Webhook";
 *
 * const handle = (requestBody: string, stripeSignatureHeader: string) =>
 *   Effect.gen(function* () {
 *     const event = yield* Webhook.constructEvent(
 *       requestBody,
 *       stripeSignatureHeader,
 *       Redacted.make("whsec_your_secret")
 *     );
 *     console.log("Event type:", event.type);
 *     return event;
 *   });
 *
 * const layer = Layer.succeed(Webhook.StripeService, new Stripe("sk_test_..."));
 * // Run once per delivery, with the raw body and its Stripe-Signature header.
 * const onDelivery = (requestBody: string, stripeSignatureHeader: string) =>
 *   Effect.runPromise(handle(requestBody, stripeSignatureHeader).pipe(Effect.provide(layer)));
 * ```
 */
export const constructEvent = (
  payload: string | Buffer,
  signature: string,
  secret: Redacted.Redacted,
  tolerance: number | "unchecked" = DEFAULT_TOLERANCE,
): Effect.Effect<Stripe.Event, SignatureVerificationError, StripeService> =>
  Effect.gen(function* () {
    const stripe = yield* StripeService;
    const header = yield* prepareForSdk(signature, secret, tolerance);

    return yield* Effect.try({
      try: () =>
        stripe.webhooks.constructEvent(payload, header, Redacted.value(secret), SDK_UNCHECKED),
      catch: (error) => sdkRefusal(error, signature),
    });
  });

/**
 * Construct an Event from a webhook payload and signature (async version)
 * with the SDK's verifier — the optional alternative to {@link verify}.
 *
 * This function verifies the webhook signature asynchronously and returns the parsed Event object.
 * It uses the Stripe SDK's `constructEventAsync` method.
 *
 * @param payload - The raw request body as a string or Buffer
 * @param signature - The Stripe-Signature header value
 * @param secret - The webhook endpoint secret (starts with `whsec_`)
 * @param tolerance - How far the signing time may be from now, either side, in
 *   seconds (default: 300), read as {@link verify} reads it. `"unchecked"`
 *   skips the timestamp check, which accepts a captured delivery forever: use
 *   it only to process stored deliveries offline.
 * @param cryptoProvider - Optional custom crypto provider
 * @returns Effect that resolves to the verified Event object
 *
 * @example
 * ```typescript
 * import { Effect, Layer, Redacted } from "effect";
 * import Stripe from "stripe";
 * import * as Webhook from "@thomasfosterau/effect-biz-stripe/Webhook";
 *
 * const handle = (requestBody: string, stripeSignatureHeader: string) =>
 *   Effect.gen(function* () {
 *     const event = yield* Webhook.constructEventAsync(
 *       requestBody,
 *       stripeSignatureHeader,
 *       Redacted.make("whsec_your_secret")
 *     );
 *     console.log("Event type:", event.type);
 *     return event;
 *   });
 *
 * const layer = Layer.succeed(Webhook.StripeService, new Stripe("sk_test_..."));
 * // Run once per delivery, with the raw body and its Stripe-Signature header.
 * const onDelivery = (requestBody: string, stripeSignatureHeader: string) =>
 *   Effect.runPromise(handle(requestBody, stripeSignatureHeader).pipe(Effect.provide(layer)));
 * ```
 */
export const constructEventAsync = (
  payload: string | Buffer,
  signature: string,
  secret: Redacted.Redacted,
  tolerance: number | "unchecked" = DEFAULT_TOLERANCE,
  cryptoProvider?: Stripe.CryptoProvider,
): Effect.Effect<Stripe.Event, SignatureVerificationError, StripeService> =>
  Effect.gen(function* () {
    const stripe = yield* StripeService;
    const header = yield* prepareForSdk(signature, secret, tolerance);

    return yield* Effect.tryPromise({
      try: () =>
        stripe.webhooks.constructEventAsync(
          payload,
          header,
          Redacted.value(secret),
          SDK_UNCHECKED,
          cryptoProvider,
        ),
      catch: (error) => sdkRefusal(error, signature),
    });
  });

/**
 * Generate a test header string for testing webhook handling
 *
 * This is useful for testing your webhook handler without needing to
 * trigger real events from Stripe.
 *
 * @param payload - The payload to sign
 * @param secret - The webhook endpoint secret
 * @param timestamp - Optional timestamp (defaults to current time)
 * @returns Effect that resolves to the signature header string
 *
 * @example
 * ```typescript
 * import { Effect, Layer, Redacted } from "effect";
 * import Stripe from "stripe";
 * import * as Webhook from "@thomasfosterau/effect-biz-stripe/Webhook";
 *
 * const program = Effect.gen(function* () {
 *   const payload = JSON.stringify({ type: "payment_intent.succeeded" });
 *   const secret = Redacted.make("whsec_test_secret");
 *   const signature = yield* Webhook.generateTestHeaderString(payload, secret);
 *
 *   // Use the signature to test your webhook handler
 *   const event = yield* Webhook.constructEvent(payload, signature, secret);
 *   return event;
 * });
 *
 * const layer = Layer.succeed(Webhook.StripeService, new Stripe("sk_test_..."));
 * await Effect.runPromise(program.pipe(Effect.provide(layer)));
 * ```
 */
export const generateTestHeaderString = (
  payload: string | Buffer,
  secret: Redacted.Redacted,
  timestamp?: number,
): Effect.Effect<string, SignatureVerificationError, StripeService> =>
  Effect.gen(function* () {
    const stripe = yield* StripeService;
    return yield* Effect.try({
      try: () =>
        stripe.webhooks.generateTestHeaderString(
          omitUndefined({
            payload: payloadText(payload),
            secret: Redacted.value(secret),
            timestamp,
          }),
        ),
      catch: () => refuse(SIGNATURE_UNAVAILABLE_MESSAGE),
    });
  });

/**
 * Generate a test header string for testing webhook handling (async version)
 *
 * This is useful for testing your webhook handler without needing to
 * trigger real events from Stripe. This version uses async cryptography.
 *
 * @param payload - The payload to sign
 * @param secret - The webhook endpoint secret
 * @param timestamp - Optional timestamp (defaults to current time)
 * @param cryptoProvider - Optional custom crypto provider
 * @returns Effect that resolves to the signature header string
 *
 * @example
 * ```typescript
 * import { Effect, Layer, Redacted } from "effect";
 * import Stripe from "stripe";
 * import * as Webhook from "@thomasfosterau/effect-biz-stripe/Webhook";
 *
 * const program = Effect.gen(function* () {
 *   const payload = JSON.stringify({ type: "payment_intent.succeeded" });
 *   const secret = Redacted.make("whsec_test_secret");
 *   const signature = yield* Webhook.generateTestHeaderStringAsync(
 *     payload,
 *     secret
 *   );
 *
 *   // Use the signature to test your webhook handler
 *   const event = yield* Webhook.constructEventAsync(
 *     payload,
 *     signature,
 *     secret
 *   );
 *   return event;
 * });
 *
 * const layer = Layer.succeed(Webhook.StripeService, new Stripe("sk_test_..."));
 * await Effect.runPromise(program.pipe(Effect.provide(layer)));
 * ```
 */
export const generateTestHeaderStringAsync = (
  payload: string | Buffer,
  secret: Redacted.Redacted,
  timestamp?: number,
  cryptoProvider?: Stripe.CryptoProvider,
): Effect.Effect<string, SignatureVerificationError, StripeService> =>
  Effect.gen(function* () {
    const stripe = yield* StripeService;
    return yield* Effect.tryPromise({
      try: () =>
        stripe.webhooks.generateTestHeaderStringAsync(
          omitUndefined({
            payload: payloadText(payload),
            secret: Redacted.value(secret),
            timestamp,
            cryptoProvider,
          }),
        ),
      catch: () => refuse(SIGNATURE_UNAVAILABLE_MESSAGE),
    });
  });

/**
 * The default tolerance, in seconds, between a signature's timestamp and now
 * (either side): Stripe's own default, for {@link verify} and the SDK-based
 * verifier alike.
 */
export const DEFAULT_TOLERANCE: number = 300;
