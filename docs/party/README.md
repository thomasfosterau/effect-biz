# Parties

Parties for effect-biz: the organisations and people a business deals with, stored once and shared by every module. A customer, a supplier and an employee are roles of one party, which holds its names, identifiers, addresses, ways of being reached and relationships to other parties.

This module is the abstract services, what they refuse, and their entities and events. [`@thomasfosterau/effect-biz-orm`](../orm/party.md) keeps parties in the host's database.

Every command is authorised by effect-auth's `Authorizer`. Install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect, Option } from "effect";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";

export const program = Effect.gen(function* () {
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

console.log(Effect.isEffect(program)); // true
```

`program` gives `["Sam Lee"]`. It says nothing of where parties are kept: a provider supplies the services, such as [`@thomasfosterau/effect-biz-orm`](../orm/party.md#example), which runs this same program on SQLite.

## Entry points

The guide is [`docs/party/parties.md`](parties.md).

| Subpath | Purpose |
| --- | --- |
| `./party/Parties` | The `Parties` service: `create`, `get`, `find`, `update`, `addRole`, `addAddress`, `addContactMechanism`, `relate`, `linkAccount`, `archive`, `restore`, `findDuplicates`, `merge`, `snapshot` and the rest, each authorised, validated and recorded; its `actions` catalogue; and `make`, which a provider builds the service with. |
| `./party/Party` | The `Party` entity, what it holds, the commands' inputs, and `PartyQuery`. |
| `./party/PartyAccess` | The effect-auth resolver that tells a policy, from what a provider reads, which person an account is linked to, and the organisations they are a contact or a manager of. |
| `./party/PartyEvent` | The domain events the commands record. |
| `./party/PartySnapshot` | Who a document was for, as they were when it was raised. |
| `./party/LastOrders` | The port that says when parties last ordered, which the CRM module's segments ask and the sales module answers. |
| `./party/TimelineSource` | The port a module contributes to a party's timeline through, which the CRM module shows. |
| `./party/Duplicate` | How likely two parties are to be one: the scoring behind `findDuplicates`. |
| `./party/Profiles` | The `Profiles` service: the terms each company sells to or buys from a party on, and its credit hold. |
| `./party/Profile`, `./party/ProfileEvent` | The `CustomerProfile` and `SupplierProfile` entities, and their events. |
| `./party/PartyImporter`, `./party/PartyAddressImporter`, `./party/ContactImporter`, `./party/ProfileImporter` | Bring organisations and people, their addresses and contacts, and the terms they are traded with on in from files, for [imports](../imports/README.md#customers-and-suppliers). |
| `./party/HttpApi` | Both services over JSON:API (`PartyGroup`, `partyHandlers`). Needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
| `./party/Rpc` | Both services over `effect/rpc` (`PartyRpcs`, `layer`). |
| `./party/Client` | Typed clients of both, for browsers. Needs `@thomasfosterau/effect-jsonapi`. |
