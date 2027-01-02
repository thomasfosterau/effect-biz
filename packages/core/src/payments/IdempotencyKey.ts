/**
 * The vendor-neutral idempotency key: how a caller makes one logical write
 * safe to repeat.
 *
 * A write that fails with an unknown outcome (a `PaymentNetworkError` after a
 * timeout, say) may or may not have been applied by the provider. Repeating it
 * blindly can charge, refund or create twice. Passing the same
 * {@link IdempotencyKey} on the repeat lets the provider recognise it as the
 * same write and answer with the original outcome instead of applying it again.
 *
 * The contract (which key, which operations, which errors to retry, how long
 * a provider remembers a key) is on {@link IdempotencyKey}, where it reaches
 * the published declarations, with an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { PaymentInvalidRequestError } from "./PaymentsError.js";

/** The shape a key must have: 1 to 64 characters of `A-Z a-z 0-9 _ -`. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A key that makes one logical write safe to repeat: a branded string of 1 to
 * 64 characters from `A-Z a-z 0-9 _ -`. Make one with {@link generate}, or
 * from a value of the caller's own with `IdempotencyKey.make` (which throws
 * on a bad shape) or {@link validate} (which fails with
 * `PaymentInvalidRequestError`).
 *
 * **The contract**
 *
 * - **One key per logical write**, created by the caller *before the first
 *   attempt* ({@link generate}) and passed unchanged on every retry of that
 *   write. A fresh key per attempt defeats the deduplication, and a key held
 *   by a layer or a scope would be shared by unrelated writes. Never reuse a
 *   key for a different write: a provider answers the same key with different
 *   parameters with an error, not the original outcome. Stripe's
 *   `idempotency_error` surfaces as `PaymentProviderError` with code
 *   `StripeIdempotencyError` (not `PaymentInvalidRequestError`).
 * - **Only on create and confirm operations** (`Customer.create`,
 *   `Product.create`, `Price.create`, `PaymentIntent.create` / `confirm`,
 *   `Subscription.create`, `Refund.create`, `CheckoutSession.create`): the
 *   operations every implementing provider can honour. Updates are set
 *   semantics and naturally repeatable. `Subscription.cancel` and
 *   `PaymentIntent.cancel` take none: not every provider can honour a key
 *   there (PayPal, a former provider, could not), and a key a provider
 *   silently dropped would be worse than none.
 * - **Retry only when the outcome is unknown or the write was not applied**:
 *   `PaymentNetworkError` (a timeout, a dropped connection),
 *   `PaymentProviderError` with `statusCode >= 500` (a vendor 5xx surfaces as
 *   this, not as `PaymentNetworkError`) and `PaymentRateLimitError` (back off
 *   for `retryAfter` first). Do not retry `PaymentInvalidRequestError`,
 *   `PaymentAuthenticationError`, or a `PaymentProviderError` below 500
 *   (including `StripeIdempotencyError`): they fail the same way again.
 * - **A window, not forever.** Providers remember a key for a limited time
 *   that differs per provider and is not promised by the type. Stripe's
 *   window is unverified. Treat a retry within a few
 *   hours as safe and a later one as a new write.
 * - **The shape is the lowest common denominator**: 1 to 64 characters from
 *   `A-Z a-z 0-9 _ -` (a UUID is 36). Stripe's limit (255) is unverified,
 *   so the shape is deliberately conservative: it
 *   leaves room for a provider with a tighter limit.
 *
 * Create the key once per logical write and reuse it on every retry of that
 * write:
 *
 * @example
 * ```typescript
 * import { Effect, Option, Schedule } from "effect";
 * import { IdempotencyKey, Refund } from "@thomasfosterau/effect-biz/Payments";
 *
 * const refund = (paymentIntent: string) =>
 *   Effect.gen(function* () {
 *     const idempotencyKey = yield* IdempotencyKey.generate; // once per logical write
 *     return yield* Refund.create({ paymentIntent, idempotencyKey }).pipe(
 *       Effect.retry({
 *         // the same key on every attempt
 *         while: (error) =>
 *           error._tag === "PaymentNetworkError" ||
 *           error._tag === "PaymentRateLimitError" ||
 *           (error._tag === "PaymentProviderError" && Option.exists(error.statusCode, (status) => status >= 500)),
 *         schedule: Schedule.exponential("200 millis"),
 *         times: 3,
 *       }),
 *     );
 *   });
 * ```
 */
export const IdempotencyKey = Schema.String.check(
  Schema.isPattern(KEY_PATTERN, {
    message: "an idempotency key is 1 to 64 characters from A-Z, a-z, 0-9, _ and -",
  }),
).pipe(Schema.brand("IdempotencyKey"));

/** An idempotency key; see {@link IdempotencyKey}. */
export type IdempotencyKey = typeof IdempotencyKey.Type;

/**
 * A new random key (a UUID, 36 characters). Run it once per logical write,
 * before the first attempt, and reuse the result on every retry of that write.
 *
 * It is drawn from the `SecureRandom` of `effect/crypto` in the context, so
 * that a test can seed it, and from Web Crypto when there is none.
 */
export const generate: Effect.Effect<IdempotencyKey> = Effect.serviceOption(
  SecureRandom.SecureRandom,
).pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.sync(() => SecureRandom.uuidV4Unsafe()),
      onSome: (random) => random.uuidV4(),
    }),
  ),
  Effect.map((uuid) => IdempotencyKey.make(uuid)),
);

/**
 * Check a key at runtime. The branded type already guarantees the shape for
 * typed code; providers call this to refuse a raw string from untyped code
 * with `PaymentInvalidRequestError` before anything is sent, instead of
 * passing a key a vendor might reject or truncate. No key succeeds as
 * `None`.
 */
export const validate = (
  key?: string,
): Effect.Effect<Option.Option<IdempotencyKey>, PaymentInvalidRequestError> =>
  key === undefined
    ? Effect.succeedNone
    : Schema.decodeEffect(IdempotencyKey)(key).pipe(
        Effect.asSome,
        Effect.mapError(
          () =>
            new PaymentInvalidRequestError({
              message: "idempotencyKey must be 1 to 64 characters from A-Z, a-z, 0-9, _ and -",
              param: Option.some("idempotencyKey"),
            }),
        ),
      );
