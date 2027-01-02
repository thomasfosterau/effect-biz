/**
 * A gift card's code: 16 characters that nobody can guess (80 random bits).
 * It is given out once, when the card is issued, and only its SHA-256 digest
 * is kept, so nothing here can say it again.
 *
 * See {@link normalise} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** Crockford's Base32: no letter that looks like a digit. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const LENGTH = 16;

const WHOLE = /^[0-9A-HJKMNP-TV-Z]{16}$/;

/** The last characters of a code, which tell cards apart and spend nothing. */
export const Ending = Schema.String.check(Schema.isPattern(/^[0-9A-HJKMNP-TV-Z]{4}$/));

/** The last characters of a code. */
export type Ending = typeof Ending.Type;

/** A code as somebody types it, which shows in no log line or error. */
export const Given = Schema.RedactedFromValue(Schema.NonEmptyString.check(Schema.isMaxLength(100)));

/** A code as somebody types it. */
export type Given = typeof Given.Type;

/** Symbols as they are printed: in fours. */
const printed = (symbols: string) => Redacted.make((symbols.match(/.{4}/gu) ?? []).join("-"));

/**
 * A code as it is printed, from how somebody typed it: in capitals and in
 * fours, whatever the spaces, and with the letters that look like a digit
 * read as one. `None` when it can't be a code.
 *
 * @example
 * ```ts
 * import { Option, Redacted } from "effect";
 * import * as CardCode from "@thomasfosterau/effect-biz/pos/CardCode";
 *
 * const typed = Redacted.make("7k3q 9xmt-o1lv 2bhd");
 * const code = Option.map(CardCode.normalise(typed), Redacted.value);
 * console.log(Option.getOrNull(code)); // "7K3Q-9XMT-011V-2BHD"
 * ```
 */
export const normalise = (code: Given): Option.Option<Redacted.Redacted> => {
  const symbols = Redacted.value(code)
    .toUpperCase()
    .replace(/[\s-]/gu, "")
    .replace(/O/gu, "0")
    .replace(/[IL]/gu, "1");
  return WHOLE.test(symbols) ? Option.some(printed(symbols)) : Option.none();
};

/** A new code, as it is printed. */
export const generate: Effect.Effect<Redacted.Redacted, never, SecureRandom.SecureRandom> =
  Effect.map(
    SecureRandom.SecureRandom.use((random) => random.randomBytes(LENGTH)),
    // Each byte gives five of its bits, so every symbol is as likely as another.
    (bytes) => printed(Array.map([...bytes], (byte) => ALPHABET.charAt(byte % 32)).join("")),
  );

/** What is kept of a code that {@link normalise} or {@link generate} gave. */
export const digestOf = (code: Redacted.Redacted): Effect.Effect<string, never, Digest.Digest> =>
  Digest.Digest.use((digest) =>
    digest.digestHex(Digest.sha256, new TextEncoder().encode(Redacted.value(code))),
  );

/** The last characters of a code that {@link normalise} or {@link generate} gave. */
export const endingOf = (code: Redacted.Redacted): Ending => Redacted.value(code).slice(-4);
