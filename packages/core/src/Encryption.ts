/**
 * Encrypts values before they are stored: a port that the host fills, with
 * {@link layer} over keys of its own or with an adapter over its key service.
 *
 * Each value is encrypted for its {@link Owner}, the record that it is kept
 * for, and decrypts for no other: whoever can write to the database can't
 * move a value to another record, or to another tenant. The name of the key
 * is kept beside the value, so that a key can be replaced while values under
 * the old one are still read.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Aead from "effect/crypto/Aead";
import type * as CryptoError from "effect/crypto/CryptoError";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as BizError from "./BizError.js";
import type * as Tenancy from "./Tenancy.js";

/** What a value is kept for. It is not encrypted, but the value decrypts only for the same one. */
export interface Owner {
  /** Whose the value is. */
  readonly tenantId: Tenancy.TenantId;
  /** What kind of thing it is kept for, e.g. `"PayeeAccount"`. One that is in use never changes. */
  readonly kind: string;
  /** Which one of that kind. */
  readonly id: string;
}

/** An encrypted value, as it is stored. */
export const Encrypted = Schema.Struct({
  /** The name of the key that it is encrypted with. */
  keyName: Schema.NonEmptyString,
  /** The value, in whatever form the implementation gives it. */
  ciphertext: Schema.NonEmptyString,
});

/** An encrypted value, as it is stored. */
export type Encrypted = typeof Encrypted.Type;

/** A stored value that can't be decrypted, and never will be as things are. It says nothing of the value. */
export class Undecryptable extends Schema.TaggedError<
  Undecryptable,
  { readonly brand: unique symbol }
>()("Undecryptable", {
  /** The name of the key beside the value. */
  keyName: Schema.String,
  /**
   * - `unknown-key`: there is no key of that name, so one was removed too soon;
   * - `refused`: the value was changed, or is another record's, or the key of
   *   that name is another.
   */
  reason: Schema.Literals(["unknown-key", "refused"]),
}) {
  /** A message with the key's name and the reason. */
  override get message(): string {
    return `A value under the key ${this.keyName} can't be decrypted: ${this.reason}`;
  }
}

/**
 * The port over the host's encryption. An adapter authenticates the owner
 * with the value, and never names a value in an error or a log line;
 * `./Testing`'s `encryptionContract` checks that it keeps them apart.
 */
export class Encryption extends Context.Service<
  Encryption,
  {
    /** The name of the key that `encrypt` uses now. What is under any other is due to be encrypted again. */
    readonly currentKey: Effect.Effect<string, BizError.Unavailable>;
    /** Encrypts a value for its owner. The same value gives something else each time. */
    readonly encrypt: (
      value: Redacted.Redacted,
      owner: Owner,
    ) => Effect.Effect<Encrypted, BizError.Unavailable>;
    /** The value, which must have been encrypted for the same owner. */
    readonly decrypt: (
      encrypted: Encrypted,
      owner: Owner,
    ) => Effect.Effect<Redacted.Redacted, BizError.Unavailable | Undecryptable>;
  }
>()("@effect-biz/Encryption/Encryption") {}

/** Raised while {@link layer} is built with keys it can't use. */
export class InvalidKeys extends Schema.TaggedError<
  InvalidKeys,
  { readonly brand: unique symbol }
>()("InvalidKeys", {
  /** The name of the key that is wrong. */
  keyName: Schema.String,
  /**
   * - `malformed`: it has no name, or is not 32 bytes in Base64;
   * - `missing`: it is to be the current one, and is not among the keys.
   */
  reason: Schema.Literals(["malformed", "missing"]),
}) {
  /** A message with the key's name and the reason. */
  override get message(): string {
    return `The encryption key ${this.keyName} is ${this.reason}`;
  }
}

const KEY_BYTES = 32;
const NONCE_BYTES = 12;

/** The first part of a ciphertext: how the rest is encrypted. */
const FORMAT = "v1.";

const utf8 = new TextEncoder();

const encodeOwner = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));

/** An owner as bytes, such that no two owners have the same. */
const bytesOf = ({ tenantId, kind, id }: Owner) =>
  Effect.map(Effect.orDie(encodeOwner([FORMAT, tenantId, kind, id])), (text) => utf8.encode(text));

/** A new key for {@link layer}: 32 random bytes in Base64, from the platform's Web Crypto. */
export const generateKey: Effect.Effect<Redacted.Redacted> = Effect.sync(() =>
  Redacted.make(Base64.encode(SecureRandom.randomBytesUnsafe(KEY_BYTES))),
);

/** The keys of {@link layer}, by names that you choose, such as the month each was made. */
export interface Keys {
  /** The name of the key that values are encrypted with from now on. */
  readonly current: string;
  /** Each key that a stored value may be under, the current one included: 32 bytes in Base64. */
  readonly keys: Readonly<Record<string, Redacted.Redacted>>;
}

const readKey = (keyName: string, secret: Redacted.Redacted) =>
  Effect.fromResult(Base64.decode(Redacted.value(secret))).pipe(
    Effect.flatMap((bytes) => Aead.key(Aead.aes256Gcm, bytes)),
    Effect.filterOrFail(
      () => keyName !== "",
      () => "unnamed",
    ),
    // The cause is dropped, as it could describe the key.
    Effect.mapError(() => new InvalidKeys({ keyName, reason: "malformed" })),
    Effect.map((key) => [keyName, key] as const),
  );

const isRefusal = ({ reason }: CryptoError.CryptoError) =>
  Predicate.isTagged(reason, "DecryptionFailed");

const make = Effect.fnUntraced(function* ({ current, keys }: Keys) {
  const aead = yield* Aead.Aead;
  const random = yield* SecureRandom.SecureRandom;
  const named = HashMap.fromIterable(
    yield* Effect.forEach(Record.toEntries(keys), ([name, secret]) => readKey(name, secret), {
      concurrency: 1,
    }),
  );
  const currentKey = yield* Effect.fromOption(
    HashMap.get(named, current),
    () => new InvalidKeys({ keyName: current, reason: "missing" }),
  );

  return Encryption.of({
    currentKey: Effect.succeed(current),
    encrypt: Effect.fnUntraced(function* (value, owner) {
      const nonce = yield* random.randomBytes(NONCE_BYTES);
      const sealed = yield* Effect.orDie(
        aead.encrypt(currentKey, utf8.encode(Redacted.value(value)), {
          nonce,
          aad: yield* bytesOf(owner),
        }),
      );

      return {
        keyName: current,
        ciphertext: `${FORMAT}${Base64.encode(Uint8Array.from([...nonce, ...sealed]))}`,
      };
    }),
    decrypt: Effect.fnUntraced(function* ({ keyName, ciphertext }, owner) {
      const refused = () => new Undecryptable({ keyName, reason: "refused" });
      const key = yield* Effect.fromOption(
        HashMap.get(named, keyName),
        () => new Undecryptable({ keyName, reason: "unknown-key" }),
      );
      const bytes = yield* ciphertext.startsWith(FORMAT)
        ? Effect.mapError(
            Effect.fromResult(Base64.decode(ciphertext.slice(FORMAT.length))),
            refused,
          )
        : Effect.fail(refused());
      if (bytes.length < NONCE_BYTES) return yield* refused();
      const opened = yield* aead
        .decrypt(key, bytes.subarray(NONCE_BYTES), {
          nonce: bytes.subarray(0, NONCE_BYTES),
          aad: yield* bytesOf(owner),
        })
        .pipe(
          Effect.catch((error) => (isRefusal(error) ? Effect.fail(refused()) : Effect.die(error))),
        );

      return Redacted.make(new TextDecoder("utf-8", { ignoreBOM: true }).decode(opened));
    }),
  });
});

/**
 * {@link Encryption} with keys that the host gives: AES-256-GCM on the
 * platform's Web Crypto, with a random nonce for each value.
 *
 * Keep the keys out of the database that they protect, and out of its
 * backups: whoever has both can read everything, and a value whose key is
 * lost is lost too.
 *
 * To replace a key, add the new one on every server, then make it the
 * `current` one, then have each thing that stores values encrypt them again,
 * and only then remove the old one.
 *
 * @example
 * ```ts
 * import { Effect, Redacted } from "effect";
 * import * as Encryption from "@thomasfosterau/effect-biz/Encryption";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const owner = {
 *   tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *   kind: "Note",
 *   id: "1",
 * };
 *
 * const program = Effect.gen(function* () {
 *   const encryption = yield* Encryption.Encryption;
 *   const stored = yield* encryption.encrypt(Redacted.make("hunter2"), owner);
 *   const value = yield* encryption.decrypt(stored, owner);
 *   // Somebody copied it to another note.
 *   const moved = yield* Effect.flip(encryption.decrypt(stored, { ...owner, id: "2" }));
 *   return [stored.keyName, Redacted.value(value), moved.message];
 * });
 *
 * const result = Effect.flatMap(Encryption.generateKey, (key) =>
 *   Effect.provide(
 *     program,
 *     // In an application, from its configuration: `Config.Redacted("ENCRYPTION_KEY")`.
 *     Encryption.layer({ current: "2027-01", keys: { "2027-01": key } }),
 *   ),
 * );
 * Effect.runPromise(result).then(console.log);
 * // ["2027-01", "hunter2", "A value under the key 2027-01 can't be decrypted: refused"]
 * ```
 */
export const layer = (keys: Keys): Layer.Layer<Encryption, InvalidKeys> =>
  Layer.effect(Encryption, make(keys)).pipe(
    Layer.provide(Layer.provideMerge(Aead.layerWebCrypto, SecureRandom.layerWebCrypto)),
  );
