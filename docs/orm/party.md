# Parties, in your database

`@thomasfosterau/effect-biz-orm/party/PartyDirectory` is a provider of [parties](../party/README.md): it keeps each tenant's parties, and the terms its companies trade with them on, in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package that parties need.

## Example

`PartyDirectory.layer` provides `Parties` and `Profiles`, over the tables that `PartyDirectory.module` makes. The program is the [guide to parties](../party/README.md#example)' own, which knows nothing of either:

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";

const program = Effect.gen(function* () {
  const parties = yield* Parties.Parties;
  const acme = yield* parties.create({
    details: new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: ["Acme"] }),
    roles: ["customer"],
  });
  const sam = yield* parties.create({
    details: new Party.Person({
      givenName: "Sam",
      familyName: Option.some("Lee"),
      preferredName: Option.none(),
    }),
    contactMechanisms: [{ kind: "email", value: "sam@example.com" }],
  });
  yield* parties.relate(sam.id, { kind: "contact-of", partyId: acme.id, role: "manager" });
  return (yield* parties.find({ relatedTo: acme.id })).items.map((party) => party.displayName);
});

// The tables.
const migrate = Migrator.run([Foundation.module, PartyDirectory.module]);

const layer = PartyDirectory.layer.pipe(
  Layer.provide([
    Extension.layerEmpty,
    Authorization.layerPermissive, // allows everything: give your own policies instead
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    SqlCompanies.layer, // the companies that a profile is of
  ]),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provide([Id.layer, Localisation.layerDefault]),
);

Effect.runPromise(
  Effect.andThen(migrate, program).pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // ["Sam Lee"]
```

Run the migrations with those of the host's other modules, before anything uses parties ([Migrations](../sql/migrations.md)). The other modules of this package read parties from the same tables, so they need `PartyDirectory.module` too.

## What a policy reads

`PartyDirectory.resolver(base?)` tells a policy which person an account is [linked to](../party/parties.md#accounts-partyaccess), and the organisations they speak for. Name it after the account's type among the host's resolvers. `base` is the host's own resolver for that type, when it has one. [Support tickets](service.md#a-help-centre) have a whole example.

## How it is kept

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `parties` | One row for each party. Its details, addresses and other lists are JSON. |
| `party_lookups` | One row for each thing a party is found by: its names, roles, tags, identifiers, accounts, email addresses, phone numbers and relationships. |
| `customer_profiles`, `supplier_profiles` | One row for each profile. |

- **`party_lookups` is derived.** Each write of a party replaces its rows in the same batch, in the form `find` compares: names and email addresses in lower case, phone numbers as `Party.phoneKey`. Read it, but write a party only through `Parties`.
- **One party for each identifier and account.** A unique index on `party_lookups` holds this when two commands commit at once: the second runs again, and fails with `AlreadyExists`.
- **Name search reads every name of the tenant**, on every dialect. The other conditions use an index. For a tenant with very many parties on Postgres, add a trigram index of your own, which `search` then uses:

  ```sql
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX ON effect_biz_party_lookups USING gin (value gin_trgm_ops) WHERE kind = 'name';
  ```

- **[Extension filters](../core/extensions.md)** use a GIN index on Postgres; SQLite and D1 read the tenant's parties.
- **Personal data** is in both `parties` and `party_lookups`.
