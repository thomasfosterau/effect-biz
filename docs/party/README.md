# Parties

Parties for effect-biz: the organisations and people a business deals with, stored once and shared by every module. A customer, a supplier and an employee are roles of one party, which holds its names, identifiers, addresses, ways of being reached and relationships to other parties.

Every command is authorised by effect-auth's `Authorizer`. Install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";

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

const layer = Parties.layer.pipe(
  Layer.provide([
    PartyRepository.layerMemory,
    ProfileRepository.layerMemory,
    UnitOfWork.layerMemory,
    EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
    Localisation.layerDefault,
    Extension.layerEmpty,
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provide(Id.layer),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // ["Sam Lee"]
```

## Entry points

The guide is [`docs/party/parties.md`](parties.md).

| Subpath | Purpose |
| --- | --- |
| `./party/Parties` | The `Parties` service: `create`, `get`, `find`, `update`, `addRole`, `addAddress`, `addContactMechanism`, `relate`, `linkAccount`, `archive`, `restore`, `findDuplicates`, `merge`, `snapshot` and the rest, each authorised, validated and recorded; its `actions` catalogue; `layer`. |
| `./party/Party` | The `Party` entity, what it holds, and the commands' inputs. |
| `./party/PartyAccess` | The effect-auth resolver that tells a policy which person an account is linked to, and the organisations they are a contact or a manager of. |
| `./party/PartyEvent` | The domain events the commands record. |
| `./party/PartyRepository` | The persistence port, its `PartyQuery`, and `layerMemory`. |
| `./party/PartySnapshot` | Who a document was for, as they were when it was raised. |
| `./party/LastOrders` | The port that says when parties last ordered, which the CRM module's segments ask and the sales module answers. |
| `./party/TimelineSource` | The port a module contributes to a party's timeline through, which the CRM module shows. |
| `./party/Duplicate` | How likely two parties are to be one: the scoring behind `findDuplicates`. |
| `./party/Profiles` | The `Profiles` service: the terms each company sells to or buys from a party on, and its credit hold. |
| `./party/Profile`, `./party/ProfileEvent`, `./party/ProfileRepository` | The `CustomerProfile` and `SupplierProfile` entities, their events, and their persistence port with its `layerMemory`. |
| `./party/Sql` | Both repositories in Postgres, SQLite or Cloudflare D1 (`layer`), and their migrations (`module`). |
| `./party/HttpApi` | Both services over JSON:API (`PartyGroup`, `partyHandlers`). Needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
| `./party/Rpc` | Both services over `effect/rpc` (`PartyRpcs`, `layer`). |
