/** A store of secrets that a test can look into, and break. */
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";

/** What the host's store of secrets holds, and whether it refuses to delete. */
export class Vault extends Context.Service<
  Vault,
  {
    readonly held: Ref.Ref<HashMap.HashMap<SecretStore.SecretRef, Redacted.Redacted>>;
    readonly isStuck: Ref.Ref<boolean>;
  }
>()("test/Vault") {}

/** The store, and what is in it. */
export const layerVault = Layer.effect(
  SecretStore.SecretStore,
  Effect.map(Vault, ({ held, isStuck }) =>
    SecretStore.SecretStore.of({
      put: (ref, secret) => Ref.update(held, HashMap.set(ref, secret)),
      get: (ref) => Effect.map(Ref.get(held), HashMap.get(ref)),
      delete: (ref) =>
        Effect.flatMap(Ref.get(isStuck), (stuck) =>
          stuck
            ? Effect.fail(new BizError.Unavailable({ service: "SecretStore" }))
            : Ref.update(held, HashMap.remove(ref)),
        ),
    }),
  ),
).pipe(
  Layer.provideMerge(
    Layer.effect(
      Vault,
      Effect.all(
        {
          held: Ref.make(HashMap.empty<SecretStore.SecretRef, Redacted.Redacted>()),
          isStuck: Ref.make(false),
        },
        { concurrency: 1 },
      ),
    ),
  ),
);
