# Secrets

`SecretStore` is where a module puts what must not be in the database: a person's tax number, a signing key, a bank account. The database has only a reference, which says nothing of the secret.

It is a port: you fill it with an adapter over your vault, your cloud's secret manager, or a table of values that you encrypt. `SecretStore.layerMemory` is for tests. It encrypts nothing, and forgets everything when the process ends.

Nothing needs a `SecretStore` until you provide a service that uses it. Today that is [HR's tax numbers](../hr/README.md#tax-numbers).

## Writing a secret store

It is three functions over references of the form `<tenant id>/<id>`: `put`, `get` and `delete`. Values travel as `Redacted`, so that none shows in a log line.

```ts skip-type-checking
import { BizError, SecretStore } from "@thomasfosterau/effect-biz";
import { Effect, Layer, Option, Redacted } from "effect";

const unavailable = () => new BizError.Unavailable({ service: "SecretStore" });

// `vault` stands for your own client.
const layerVault = Layer.succeed(
  SecretStore.SecretStore,
  SecretStore.SecretStore.of({
    put: (ref, secret) =>
      vault.write(ref, Redacted.value(secret)).pipe(Effect.mapError(unavailable)),
    get: (ref) =>
      vault
        .read(ref)
        .pipe(
          Effect.map(Option.map((value) => Redacted.make(value))),
          Effect.mapError(unavailable),
        ),
    delete: (ref) => vault.destroy(ref).pipe(Effect.mapError(unavailable)),
  }),
);
```

- **Encrypt what you write**, with a key that is not in the same database.
- **Delete for good.** Turn off versions and recovery windows, or a removed secret is still there.
- **Fail with `Unavailable` alone**, and put no value in an error, a log line or a span.
- **Run `Testing.secretStoreContract()`** against your adapter.

## Using it in a module

Store each value under a new reference (`SecretStore.newRef`), then commit the reference, then delete the one it replaced. A command that fails has then overwritten nothing.
