/**
 * What must not be in the database as it is, such as the keys that webhooks
 * are signed with: in the database, encrypted with a key that is not.
 */
import * as SecretStore from "@thomasfosterau/effect-biz-orm/SecretStore";
import * as Encryption from "@thomasfosterau/effect-biz/Encryption";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

/** The key in `ENCRYPTION_KEY`, or one that goes when the host stops, as its temporary database does. */
const encryption = Layer.unwrap(
  Effect.gen(function* () {
    const given = yield* Config.option(Config.Redacted("ENCRYPTION_KEY"));
    const key = yield* Option.match(given, {
      onNone: () => Encryption.generateKey,
      onSome: Effect.succeed,
    });

    return Encryption.layer({ current: "host", keys: { host: key } });
  }),
);

/** The store of secrets, over the host's database. */
export const layer = SecretStore.layer.pipe(Layer.provide(encryption));
