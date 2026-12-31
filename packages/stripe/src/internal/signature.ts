/**
 * The WebCrypto half of the webhook verifier (`Webhook.verifySignature`):
 * parsing the `Stripe-Signature` header, computing Stripe's `v1` MAC, and
 * comparing digests in constant time. Nothing here needs Node or the SDK: the
 * MAC is `effect/crypto`'s, over the `WebCrypto` reference (by default
 * `globalThis.crypto`, which every Worker and Node has).
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";

/** The parsed `Stripe-Signature` header: `t=<unix>,v1=<hex>[,v1=<hex>…]`. */
export interface ParsedSignature {
  /** The signing time, in UNIX seconds. */
  readonly timestamp: number;
  /** Every `v1` digest the header carries (more than one during a secret rotation). */
  readonly candidates: ReadonlyArray<string>;
}

const DIGITS = /^\d+$/;

/**
 * Parse `t=<unix>,v1=<hex>,v1=<hex>` into its parts.
 *
 * Permissive about order and about schemes other than `v1` (`v0` is a Stripe
 * CLI artefact and is simply not collected); strict about the two things that
 * matter: a timestamp of decimal digits, and at least one non-empty `v1`.
 * `none` means the header is malformed.
 */
export const parseSignatureHeader = (header: string): Option.Option<ParsedSignature> => {
  const fields = Array.flatMap(header.split(","), (part) => {
    const separator = part.indexOf("=");
    return separator === -1
      ? []
      : [[part.slice(0, separator).trim(), part.slice(separator + 1).trim()] as const];
  });
  const timestamp = Option.map(
    Array.findLast(fields, ([key, value]) => key === "t" && DIGITS.test(value)),
    ([, value]) => Number(value),
  );
  const candidates = Array.filterMap(fields, ([key, value]) =>
    key === "v1" && value !== "" ? Result.succeed(value) : Result.failVoid,
  );
  return Option.flatMap(timestamp, (time) =>
    Array.match(candidates, {
      onEmpty: () => Option.none<ParsedSignature>(),
      onNonEmpty: (values) => Option.some({ timestamp: time, candidates: values }),
    }),
  );
};

/** A `v1` digest as Stripe writes it: 32 bytes in lowercase hex. */
const V1_DIGEST = /^[0-9a-f]{64}$/;

/**
 * Whether any candidate is the hex of `expected`. A candidate that is not a
 * `v1` digest is a mismatch; every other one is compared in constant time,
 * with no early exit, so two digests during a rotation cost the same whichever
 * matched.
 */
export const anyMatches = (expected: Uint8Array, candidates: ReadonlyArray<string>): boolean =>
  Array.reduce(
    candidates,
    false,
    (matched, candidate) =>
      (V1_DIGEST.test(candidate) &&
        Result.match(Hex.decode(candidate), {
          onFailure: () => false,
          onSuccess: (bytes) => Mac.timingSafeEqual(expected, bytes),
        })) ||
      matched,
  );

/** The payload as bytes: a string is UTF-8 encoded, bytes are signed as received. */
export const toBytes = (payload: string | Uint8Array): Uint8Array =>
  Predicate.isString(payload) ? new TextEncoder().encode(payload) : payload;

const macLayer = /* @__PURE__ */ Layer.provide(Mac.layerWebCrypto, SecureRandom.layerWebCrypto);

/**
 * Stripe's `v1` digest: HMAC-SHA256 with `secret` over `${timestamp}.` followed
 * by the raw payload bytes.
 *
 * `Mac.key` refuses an empty secret before WebCrypto sees it (a MAC under an
 * empty key is one anybody can compute). Any crypto failure fails with
 * `onFailure()`: the verifier fails closed. That includes the defects
 * `effect/crypto` dies with, for a runtime without `crypto.subtle` or a
 * WebCrypto rejection it doesn't recognise. The cause is dropped, since it
 * could describe the key material.
 */
export const signatureDigest = <E>(
  secret: Redacted.Redacted,
  timestamp: number,
  payload: Uint8Array,
  onFailure: () => E,
): Effect.Effect<Uint8Array, E> =>
  Effect.gen(function* () {
    const encoder = new TextEncoder();
    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(Mac.hmacSha256, encoder.encode(Redacted.value(secret)));
    const prefix = encoder.encode(`${timestamp}.`);
    const signed = new Uint8Array(prefix.length + payload.length);
    signed.set(prefix, 0);
    signed.set(payload, prefix.length);
    return yield* mac.sign(key, signed);
  }).pipe(
    Effect.provide(macLayer),
    Effect.mapError(onFailure),
    Effect.catchDefect(() => Effect.fail(onFailure())),
  );
