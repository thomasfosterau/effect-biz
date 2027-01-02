/**
 * Where secrets are kept: a port the host fills with an adapter over its
 * vault, its cloud's secret manager, or a table of values that it encrypts.
 *
 * A module keeps only a {@link SecretRef}, which says nothing of the secret,
 * in the database, and gives the store what must not be there: a person's tax
 * number, a signing key, a bank account. Values travel as `Redacted`, so a
 * log line or an error never shows one.
 *
 * An adapter keeps these promises, which `./Testing`'s `secretStoreContract`
 * checks: `put` replaces what the reference held, `get` returns the value
 * exactly or `None`, and `delete` of a reference that holds nothing succeeds.
 * It encrypts what it writes, fails only with `Unavailable`, and never names a
 * value in a log line.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import type * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type * as BizError from "./BizError.js";
import * as Id from "./Id.js";
import * as Tenancy from "./Tenancy.js";

/** What a secret is found by: `<tenant id>/<an id of its own>`. It says nothing of the secret. */
export const SecretRef = Schema.NonEmptyString.pipe(Schema.brand("SecretRef"));

/** What a secret is found by. */
export type SecretRef = typeof SecretRef.Type;

const SecretId = Id.make("SecretId");

/**
 * A new reference, for the current tenant. Store each value under a reference
 * of its own, rather than in place of the last: a command that then fails has
 * overwritten nothing.
 */
export const newRef: Effect.Effect<SecretRef, never, Id.IdGenerator | Tenancy.TenantContext> =
  Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
    Effect.map(Id.generate(SecretId), (id) => SecretRef.make(`${tenantId}/${id}`)),
  );

/** The port over wherever the host keeps its secrets. */
export class SecretStore extends Context.Service<
  SecretStore,
  {
    /** Stores a secret under a reference, in place of any there. */
    readonly put: (
      ref: SecretRef,
      secret: Redacted.Redacted,
    ) => Effect.Effect<void, BizError.Unavailable>;
    /** The secret under a reference; `None` when it holds nothing. */
    readonly get: (
      ref: SecretRef,
    ) => Effect.Effect<Option.Option<Redacted.Redacted>, BizError.Unavailable>;
    /** Deletes what a reference holds, for good. One that holds nothing is no failure. */
    readonly delete: (ref: SecretRef) => Effect.Effect<void, BizError.Unavailable>;
  }
>()("@effect-biz/SecretStore/SecretStore") {}

/**
 * A {@link SecretStore} in memory, for tests: it forgets everything when the
 * process ends, and encrypts nothing.
 *
 * @example
 * ```ts
 * import { Effect, Option, Redacted } from "effect";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const secrets = yield* SecretStore.SecretStore;
 *   const ref = yield* SecretStore.newRef;
 *   yield* secrets.put(ref, Redacted.make("hunter2"));
 *   const stored = yield* secrets.get(ref);
 *   yield* secrets.delete(ref);
 *   return [String(Option.getOrThrow(stored)), Option.isNone(yield* secrets.get(ref))];
 * });
 *
 * const result = program.pipe(
 *   Effect.provide([SecretStore.layerMemory, Id.layer]),
 *   Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 * );
 * console.log(Effect.runSync(result)); // ["<redacted>", true]
 * ```
 */
export const layerMemory: Layer.Layer<SecretStore> = Layer.effect(
  SecretStore,
  Effect.map(Ref.make(HashMap.empty<SecretRef, Redacted.Redacted>()), (stored) =>
    SecretStore.of({
      put: (ref, secret) => Ref.update(stored, HashMap.set(ref, secret)),
      get: (ref) => Effect.map(Ref.get(stored), HashMap.get(ref)),
      delete: (ref) => Ref.update(stored, HashMap.remove(ref)),
    }),
  ),
);
