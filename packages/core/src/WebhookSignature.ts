/**
 * Signs webhooks, and checks their signatures, as
 * [Standard Webhooks](https://www.standardwebhooks.com) has it, so that a
 * receiver can use any of its libraries.
 *
 * {@link sign} gives the three headers of a delivery: `webhook-id`,
 * `webhook-timestamp` and `webhook-signature`, an HMAC-SHA256 over the id, the
 * time and the body. {@link verify} is for a receiver. Both take several
 * secrets, so that a secret can be replaced while the old one still counts.
 *
 * Only the symmetric scheme (`v1`) is here. A signature of another scheme
 * beside it is ignored.
 *
 * See {@link verify} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import { constVoid } from "effect/Function";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/** The prefix of a signing secret, before its bytes in Base64. */
const SECRET_PREFIX = "whsec_";

/** The prefix of a signature of the symmetric scheme. */
const SIGNATURE_PREFIX = "v1,";

/** How many random bytes a new secret has: the standard asks for 24 to 64. */
const SECRET_BYTES = 32;

/**
 * Why a webhook can't be signed, or is refused. It holds no secret and
 * nothing of the webhook. A receiver answers each of them with a bare 400,
 * as saying which one helps whoever forges the next.
 */
export class WebhookSignatureError extends Schema.TaggedError<
  WebhookSignatureError,
  { readonly brand: unique symbol }
>()("WebhookSignatureError", {
  /**
   * - `malformed`: a header is missing, or is not in the standard's form;
   * - `outside-tolerance`: it was signed too long ago, or in the future;
   * - `mismatch`: no signature is of this webhook under these secrets;
   * - `unusable-secret`: a secret is not `whsec_` and Base64, which is the
   *   mistake of whoever configured it.
   */
  reason: Schema.Literals(["malformed", "outside-tolerance", "mismatch", "unusable-secret"]),
}) {
  /** A message with the reason alone. */
  override get message(): string {
    return `The webhook's signature failed: ${this.reason}`;
  }
}

const failed = (reason: WebhookSignatureError["reason"]) => new WebhookSignatureError({ reason });

/** The secrets of one endpoint: the current one, and any that it replaced and that still count. */
export type Secrets = Array.NonEmptyReadonlyArray<Redacted.Redacted>;

/**
 * A new signing secret: `whsec_` and 32 random bytes in Base64. Each endpoint
 * needs its own. It is drawn from the `SecureRandom` of `effect/crypto` in
 * the context, and from Web Crypto when there is none.
 */
export const generateSecret: Effect.Effect<Redacted.Redacted> = Effect.serviceOption(
  SecureRandom.SecureRandom,
).pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.sync(() => SecureRandom.randomBytesUnsafe(SECRET_BYTES)),
      onSome: (random) => random.randomBytes(SECRET_BYTES),
    }),
  ),
  Effect.map((bytes) => Redacted.make(`${SECRET_PREFIX}${Base64.encode(bytes)}`)),
);

const macLayer = /* @__PURE__ */ Layer.provide(Mac.layerWebCrypto, SecureRandom.layerWebCrypto);

const toBytes = (text: string) => new TextEncoder().encode(text);

/** The bytes of a secret, which may be written without its prefix. */
const keyOf = (secret: Redacted.Redacted) =>
  Effect.fromResult(
    Base64.decode(Redacted.value(secret).replace(new RegExp(`^${SECRET_PREFIX}`, "u"), "")),
  );

/**
 * The signature of a webhook under each secret. Whatever goes wrong is the
 * secret's fault, and the cause is dropped, as it could describe the key.
 */
const signatures = (
  secrets: Secrets,
  prefix: string,
  body: string | Uint8Array,
): Effect.Effect<Array.NonEmptyReadonlyArray<Uint8Array>, WebhookSignatureError> =>
  Effect.gen(function* () {
    const mac = yield* Mac.Mac;
    const start = toBytes(prefix);
    const rest = Predicate.isString(body) ? toBytes(body) : body;
    const signed = new Uint8Array(start.length + rest.length);
    signed.set(start, 0);
    signed.set(rest, start.length);
    return yield* Effect.forEach(
      secrets,
      (secret) =>
        Effect.flatMap(keyOf(secret), (bytes) =>
          Effect.flatMap(Mac.key(Mac.hmacSha256, bytes), (key) => mac.sign(key, signed)),
        ),
      { concurrency: 1 },
    );
  }).pipe(
    Effect.provide(macLayer),
    Effect.mapError(() => failed("unusable-secret")),
    Effect.catchDefect(() => Effect.fail(failed("unusable-secret"))),
  );

const nowInSeconds = Effect.map(Clock.currentTimeMillis, (now) => Math.floor(now / 1000));

/** What a delivery is signed with. */
export interface SignOptions {
  /**
   * The webhook's id: the same each time it is sent, so that a receiver can
   * drop a repeat. It can't hold a full stop, which would let one webhook
   * pass for another.
   */
  readonly id: string;
  /** The body, exactly as it is sent. */
  readonly body: string | Uint8Array;
  /** The endpoint's secrets. The webhook is signed with each. */
  readonly secrets: Secrets;
}

/**
 * The headers of a delivery made now, signed with every secret. Sign again
 * for each attempt: a receiver refuses an old time. An id that can't be
 * signed is `malformed`.
 */
export const sign = Effect.fnUntraced(function* ({
  id,
  body,
  secrets,
}: SignOptions): Effect.fn.Return<
  {
    readonly "webhook-id": string;
    readonly "webhook-timestamp": string;
    readonly "webhook-signature": string;
  },
  WebhookSignatureError
> {
  if (!ID.test(id)) return yield* failed("malformed");
  const timestamp = String(yield* nowInSeconds);
  const made = yield* signatures(secrets, `${id}.${timestamp}.`, body);

  return {
    "webhook-id": id,
    "webhook-timestamp": timestamp,
    "webhook-signature": Array.map(
      made,
      (signature) => `${SIGNATURE_PREFIX}${Base64.encode(signature)}`,
    ).join(" "),
  };
});

/** An id: visible ASCII, so that it can be a header, without a full stop. */
const ID = /^[!-\-/-~]+$/u;

/** A time in whole seconds, short enough to be an exact number. */
const SECONDS = /^\d{1,15}$/u;

/** What a receiver checks a delivery with. */
export interface VerifyOptions {
  /** The request's headers: a web `Headers`, or a record with names in any case. */
  readonly headers: Headers.Input;
  /** The body's bytes exactly as they came, never JSON that was parsed and written again. */
  readonly body: string | Uint8Array;
  /** The secrets that count. One that matches is enough. */
  readonly secrets: Secrets;
  /** How far from now it may have been signed, either way. 5 minutes by default. */
  readonly tolerance?: Duration.Input;
}

/**
 * Checks that a webhook is from a holder of one of the secrets and was signed
 * just now, and gives its id. Nothing in the body is to be believed before.
 *
 * The same webhook can come more than once, so act on its id once, with
 * `./WebhookInbox`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as WebhookSignature from "@thomasfosterau/effect-biz/WebhookSignature";
 *
 * const program = Effect.gen(function* () {
 *   const secret = yield* WebhookSignature.generateSecret;
 *   const body = JSON.stringify({ hello: "world" });
 *   // The sender
 *   const headers = yield* WebhookSignature.sign({ id: "msg_1", body, secrets: [secret] });
 *   // The receiver
 *   const { id } = yield* WebhookSignature.verify({ headers, body, secrets: [secret] });
 *   const forged = yield* Effect.flip(
 *     WebhookSignature.verify({ headers, body: "{}", secrets: [secret] }),
 *   );
 *   return [id, forged.reason];
 * });
 *
 * Effect.runPromise(program).then(console.log); // ["msg_1", "mismatch"]
 * ```
 */
export const verify = Effect.fnUntraced(function* (
  options: VerifyOptions,
): Effect.fn.Return<{ readonly id: string }, WebhookSignatureError> {
  const headers = Headers.fromInput(options.headers);
  const given = Option.all({
    id: Option.filter(Headers.get(headers, "webhook-id"), (id) => ID.test(id)),
    timestamp: Option.filter(Headers.get(headers, "webhook-timestamp"), (at) => SECONDS.test(at)),
    signature: Headers.get(headers, "webhook-signature"),
  });
  if (Option.isNone(given)) return yield* failed("malformed");
  const { id, timestamp, signature } = given.value;

  const age = Math.abs((yield* nowInSeconds) - Number(timestamp));
  const tolerance = Duration.toSeconds(options.tolerance ?? "5 minutes");
  // Written so that a tolerance that is no number lets nothing by.
  if (!(age <= tolerance)) return yield* failed("outside-tolerance");

  const expected = yield* signatures(options.secrets, `${id}.${timestamp}.`, options.body);
  const candidates = Array.filterMap(signature.split(" "), (part) =>
    part.startsWith(SIGNATURE_PREFIX)
      ? Result.mapError(Base64.decode(part.slice(SIGNATURE_PREFIX.length)), constVoid)
      : Result.failVoid,
  );
  // Every pair is compared, so that the time taken says nothing of which matched.
  const matches = Array.filter(
    Array.flatMap(candidates, (candidate) =>
      Array.map(expected, (each) => Mac.timingSafeEqual(each, candidate)),
    ),
    (isEqual) => isEqual,
  );

  return Array.isReadonlyArrayNonEmpty(matches) ? { id } : yield* failed("mismatch");
});
