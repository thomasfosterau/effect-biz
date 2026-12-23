# Parties

A party is an organisation or a person a business deals with. Each is stored once, and what it is to the business is a role, so a supplier that starts buying from you is the same party with a second role. Other modules hold a `PartyId`. See also [localisation](../core/localisation.md), [extension fields](../core/extensions.md) and [authorisation](../core/authorization.md).

## What a party holds (`./Party`)

- **Its details**: an `Organisation` (legal and trading names) or a `Person` (given, family and preferred names). One never becomes the other.
- **A display name**: the first trading name or the legal name, or a person's preferred or given name with the family name. It follows the details until a host sets its own.
- **Roles**: `customer`, `supplier`, `contact`, `employee`, or a host's own in kebab case.
- **Identifiers**: a scheme and a value (`AU.ABN`), normalised and checked by the host's locale packages. No two parties of a tenant share one, archived or not.
- **Addresses**, each `billing`, `shipping`, `registered` or `postal`, and **contact mechanisms**, each an `email`, `phone` or `website`. The first of each type is the default (or preferred) until another asks to be; removing it passes the default to the first left.
- **Relationships** to other parties of the tenant: `contact-of`, `subsidiary-of` or `parent-of`, with an optional role and title. The party that is the contact holds it; `find({ relatedTo })` reads it from the other side.
- **Accounts**: the sign-in accounts that are this person, as effect-auth names them. A person only.
- **Tags** and **extensions**, the host's own.

## The service (`./Parties`)

Every command authorises, validates, then commits its change and its event in one unit of work. A command takes the version the caller loaded as an optional last argument: if the party has changed since, it fails with `ConcurrencyConflict`. A command that would change nothing succeeds without a write or an event.

```ts
import { Effect, Layer } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";

// The sales team may do anything with a party but archive it.
const policies = [
  Auth.Policy.permit({
    id: "sales-manage-parties",
    principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
    resource: Auth.Policy.isType("Party"),
  }),
  Auth.Policy.forbid({
    id: "no-archiving",
    action: Auth.Policy.eq(Auth.Entity.ref("Action", Parties.actions.action("archive"))),
  }),
];
const model = Authorization.model({ principals: ["User"], catalogues: [Parties.actions] });

const layer = Parties.layer.pipe(
  Layer.provide([
    PartyRepository.layerMemory,
    UnitOfWork.layerMemory,
    EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
    Localisation.layerDefault,
    Extension.layerEmpty,
    Auth.Authorizer.Authorizer.layer({ policies, model }),
  ]),
  Layer.provide(Id.layer),
);

const program = Effect.gen(function* () {
  const parties = yield* Parties.Parties;
  const acme = yield* parties.create({
    details: new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: [] }),
    contactMechanisms: [{ kind: "email", value: "accounts@example.com", purpose: "accounts" }],
  });
  const customer = yield* parties.addRole(acme.id, "customer", acme.audit.version);
  const stale = yield* Effect.flip(parties.addRole(acme.id, "supplier", acme.audit.version));
  const denied = yield* Effect.flip(parties.archive(acme.id));
  return [customer.roles, stale._tag, denied._tag];
});

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "ana")),
  ),
).then(console.log); // [["customer"], "ConcurrencyConflict", "Forbidden"]
```

| Action | Resource | Asked by |
| --- | --- | --- |
| `party:create` | `Party::"<new id>"` | `create` |
| `party:read` | `Party::"<id>"` | `get` |
| `party:list` | `Party::"*"` | `find` |
| `party:update` | `Party::"<id>"` | `update`, and every command on roles, addresses, contact mechanisms and relationships |
| `party:link-account` | `Party::"<id>"` | `linkAccount`, `unlinkAccount` |
| `party:archive`, `party:restore` | `Party::"<id>"` | `archive`, `restore` |

`party:list` grants every party of the tenant: `find` does not filter its results by `party:read`. Give it only to principals who may see them all.

`get` returns an archived party; `find` hides it unless asked (`archived: "include"`). An archived party refuses every change until it is restored.

## Accounts (`./PartyAccess`)

`linkAccount(partyId, { type: "User", id })` records that a sign-in account is a person, and `unlinkAccount` ends it. An account is linked to one party of a tenant at most: `AlreadyExists` if another has it. A link gives access to whatever policies grant that person, so it has its own action, and a host links an account only once it knows whose it is. A matching email address is not enough.

`PartyAccess.resolver` gives effect-auth's policies what they need to use it: for a linked account, its `party`, the organisations it is a `contactOf`, and those it is `managerOf` (a `contact-of` relationship whose role is `manager`). Compose it into the host's `EntityResolver` under the account's type, and declare `PartyAccess.declaration` in the model. It is read for every decision, so unlinking an account, ending the relationship or archiving the person ends the access at once. [Support tickets](../service/tickets.md) use it to decide which tickets a customer sees.

## Finding parties

`find` takes core's `Query` ([repositories](../core/repositories.md)), whose `search` matches any of a party's names, plus `kind`, `role`, `tag`, `identifier`, `email` (in any case), `account` and `relatedTo`. All must hold, and results come a page at a time.

## Events (`./PartyEvent`)

`party.created`, `party.updated`, `party.role-added` / `-removed`, `party.address-added` / `-updated` / `-removed`, `party.contact-mechanism-added` / `-updated` / `-removed`, `party.related`, `party.unrelated`, `party.account-linked`, `party.account-unlinked`, `party.archived` and `party.restored`. `party.updated` names the fields that changed. A payload carries ids, never a name, an address or a contact detail: a subscriber that needs one loads the party.
