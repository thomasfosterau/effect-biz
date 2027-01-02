# Secrets

`SecretStore` is where a module puts what must not be in the database as it is: a person's tax number, a signing key, a bank account. The module keeps only a reference, which says nothing of the secret.

It is a port. Fill it with [the store in your own database](#in-your-database), which encrypts each secret with a key that you hold, or with [an adapter of your own](#writing-a-secret-store) over your vault or your cloud's secret manager. `SecretStore.layerMemory` is for tests. It encrypts nothing, and forgets everything when the process ends.

Nothing needs a `SecretStore` until you provide a service that uses it. Today those are [HR's tax numbers](../hr/README.md#tax-numbers) and [outgoing webhooks](../webhooks/README.md), for signing secrets.

## In your database

`@thomasfosterau/effect-biz-orm/SecretStore` keeps each secret in a table, encrypted by an `Encryption`, which `Encryption.layer` makes from your keys.

```ts
import { Effect, Layer, Redacted } from "effect";
import * as Encryption from "@thomasfosterau/effect-biz/Encryption";
import * as SecretStore from "@thomasfosterau/effect-biz-orm/SecretStore";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";

// Once, before anything uses the store. List it with your other modules.
export const migrate = Migrator.run([SecretStore.module]);

// From your environment: `Config.Redacted("ENCRYPTION_KEY_2027_01")`.
const secrets = (key: Redacted.Redacted) =>
  SecretStore.layer.pipe(
    Layer.provide(Encryption.layer({ current: "2027-01", keys: { "2027-01": key } })),
  );

console.log(Layer.isLayer(secrets(Redacted.make("...")))); // true
```

A key is 32 random bytes in Base64, such as `openssl rand -base64 32` or `Encryption.generateKey` gives. Its name is for you to choose, and is stored beside each secret: the month that it was made does well.

- **Keep the keys out of the database and its backups.** Whoever has both a key and the data can read the secrets. So can whoever controls a server that is running, as it has the key.
- **Keep a copy of each key somewhere safe.** A secret whose key is lost is lost.
- **It is AES-256-GCM** on the platform's own Web Crypto, with a random nonce for each secret. Replace a key before it has encrypted 2^32 values (about four thousand million).
- **A secret decrypts under its own reference alone.** One that somebody changed in the database, or copied from another reference or tenant, is a defect when it is read, and so is one whose key is missing.

### Replacing a key

1. **Add the new key** to `keys` on every server, and leave `current` as it is. Every server can now read what the new key encrypts.
2. **Make it `current`** on every server. New secrets use it, and the old ones are still read with the key that is named beside them.
3. **Run `SecretStore.reencrypt`** for each tenant. It encrypts again whatever is under another key, while the application runs, and you can run it again if it is cut short.
4. **Remove the old key** once `reencrypt` has run for every tenant and `refused` nothing. A backup from before still needs it.

```ts
import { Effect } from "effect";
import * as SecretStore from "@thomasfosterau/effect-biz-orm/SecretStore";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";

export const reencryptAll = (tenants: ReadonlyArray<Tenancy.TenantId>) =>
  Effect.forEach(
    tenants,
    (tenantId) => Tenancy.withTenant(SecretStore.reencrypt, tenantId), // { count, refused }
    { concurrency: 1 },
  );

console.log(Effect.isEffect(reencryptAll([]))); // true
```

When a key has leaked, replace the secrets too: whoever has the key and an old copy of the database has them already.

### With a key service

`Encryption` is a port as well. To have a key service encrypt, so that no key is ever on your servers, write its three functions over the service's client: `encrypt`, `decrypt` and `currentKey`. Pass the whole owner (tenant, kind and id) as the data that the service authenticates, and run `Testing.encryptionContract()` against the adapter.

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

- **Encrypt what you write**, if the vault does not.
- **Delete for good.** Turn off versions and recovery windows, or a removed secret is still there.
- **Fail with `Unavailable` alone**, and put no value in an error, a log line or a span.
- **Run `Testing.secretStoreContract()`** against your adapter.

## Using it in a module

Store each value under a new reference (`SecretStore.newRef`), then commit the reference, then delete the one it replaced. A command that fails has then overwritten nothing.
