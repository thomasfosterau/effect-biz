# Parties

A party is an organisation or a person a business deals with. Each is stored once, and what it is to the business is a role, so a supplier that starts buying from you is the same party with a second role. Other modules hold a `PartyId`. See also [localisation](../core/localisation.md), [extension fields](../core/extensions.md) and [authorisation](../core/authorization.md).

## What a party holds (`./Party`)

- **Its details**: an `Organisation` (legal and trading names) or a `Person` (given, family and preferred names). One never becomes the other.
- **A display name**: the first trading name or the legal name, or a person's preferred or given name with the family name. It follows the details until a host sets its own.
- **Roles**: `customer`, `supplier`, `contact`, `employee`, or a host's own in kebab case.
- **Identifiers**: a scheme and a value (`AU.ABN`), normalised and checked by the host's locale packages. No two parties of a tenant share one, archived or not.
- **Addresses**, each `billing`, `shipping`, `registered` or `postal`, and **contact mechanisms**, each an `email`, `phone` or `website`. The first of each type is the default (or preferred) until another asks to be; removing it passes the default to the first left.
- **Relationships** to other parties of the tenant: `contact-of`, `subsidiary-of` or `parent-of`, with an optional role and title. The party that is the contact holds it; `find({ relatedTo })` reads it from the other side. `addContact` makes a person a contact of an organisation in one step, creating either or both of them when they are not stored yet.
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
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";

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
    ProfileRepository.layerMemory,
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
| `party:read` | `Party::"<id>"` | `get`, `snapshot` |
| `party:list` | `Party::"*"` | `find`, `findDuplicates` |
| `party:update` | `Party::"<id>"` | `update`, and every command on roles, addresses, contact mechanisms and relationships |
| `party:link-account` | `Party::"<id>"` | `linkAccount`, `unlinkAccount`, and `merge`, of the survivor, when a merged party has an account |
| `party:archive`, `party:restore` | `Party::"<id>"` | `archive`, `restore` |
| `party:merge` | `Party::"<id>"` | `merge`, of each party in it |

`party:list` grants every party of the tenant: `find` does not filter its results by `party:read`. Give it only to principals who may see them all.

`get` returns an archived party; `find` hides it unless asked (`archived: "include"`). An archived party refuses every change until it is restored.

## Accounts (`./PartyAccess`)

`linkAccount(partyId, { type: "User", id })` records that a sign-in account is a person, and `unlinkAccount` ends it. An account is linked to one party of a tenant at most: `AlreadyExists` if another has it. A link gives access to whatever policies grant that person, so it has its own action, and a host links an account only once it knows whose it is. A matching email address is not enough.

`PartyAccess.resolver` gives effect-auth's policies what they need to use it: for a linked account, its `party`, the organisations it is a `contactOf`, and those it is `managerOf` (a `contact-of` relationship whose role is `manager`). Compose it into the host's `EntityResolver` under the account's type, and declare `PartyAccess.declaration` in the model. It is read for every decision, so unlinking an account, ending the relationship or archiving the person ends the access at once. [Support tickets](../service/tickets.md) use it to decide which tickets a customer sees.

## Finding parties

`find` takes core's `Query` ([repositories](../core/repositories.md)), whose `search` matches any of a party's names, plus `kind`, `role`, `tag`, `identifier`, `email` (in any case), `phone` (by its last eight digits), `account` and `relatedTo`. `extensions` takes conditions on the host's own [extension fields](../core/extensions.md). All must hold, and results come a page at a time.

## Duplicates and merging

`findDuplicates` takes a party about to be created, or a stored one, and returns the parties that may be the same, each with a score from 0 to 1 and its reasons. An identifier in common settles it, at 1. A like name, an email address, a phone number and an email domain each add to the score, and a candidate needs 0.5 (`./Duplicate` has the weights). It compares only parties that share an identifier, an email address, a phone number or one of the name's three longest words, and at most 500 for each.

`merge(survivor, others, choices)` moves everything the others hold to the survivor, in one unit of work:

- **Joined**: roles, tags, identifiers, addresses, contact mechanisms, relationships and accounts, each once. The survivor's defaults stay the defaults.
- **Chosen**: the details, the display name and, where two share a namespace, the extension. They are the survivor's unless `choices` names another party.
- **Moved**: other parties' relationships to a merged party, and its profiles. Where the survivor has a profile with the same company, its own terms stay, and it is on credit hold if either was. An archived party's relationships are left as they are.

A merge can't be undone: to separate the two again, create a new party. A merged party keeps its names but refuses every command. `find` returns it only for `mergedInto`, and `get` returns the survivor, whose id then differs from the one asked for. A module that holds party ids subscribes to `party.merged` and replaces each of `mergedIds` with `partyId`.

## Trading terms (`./Profiles`)

A `CustomerProfile` holds the terms one of your companies sells to a party on: currency, credit limit, billing and shipping addresses, sales rep and group, the code of its [payment terms](../payment-terms/README.md), its [tax treatment](../tax/README.md#which-code-a-line-gets), and how its orders ship and are invoiced unless they say otherwise. A `SupplierProfile` holds those it buys on: currency, lead time, minimum order, remittance address, category, the code of its payment terms and its tax treatment. A profile takes any code: one that no terms have is refused only when a due date is worked out. A `taxTreatment`, such as `export`, is any text that the company's tax rules name. A party has at most one of each with each company, whatever its roles.

`setCustomerProfile` and `setSupplierProfile` create a profile or replace all of its terms: a term left out is unset. `placeOnCreditHold` and `releaseCreditHold` change only the hold, so a policy can give them to other people (`customer-profile:place-hold`, `customer-profile:release-hold`). The service doesn't know what a customer owes; the module that sells on credit compares that with the limit.

`Profiles.layer` takes the same repositories, unit of work and recorder as `Parties.layer`, and core's `CompanyRepository`.

## Snapshots for documents (`./PartySnapshot`)

`snapshot(id, { purpose, companyId })` returns who a document is for, as they are now: names, identifiers, an address (also as printed lines), an email address and a phone number. The document stores it, so a later change to the party doesn't redirect a shipment.

| Purpose | Address, first that the party has |
| --- | --- |
| `billing` | the customer profile's billing address, then the default `billing`, `postal` or `registered` one |
| `shipping` | the customer profile's shipping address, then the default `shipping` one; otherwise none |
| `remittance` | the supplier profile's remittance address, then as for `billing` |

A contact mechanism whose own `purpose` is the document's (`"billing"`) is used before the preferred one.

## Events (`./PartyEvent`, `./ProfileEvent`)

`party.created`, `party.updated`, `party.role-added` / `-removed`, `party.address-added` / `-updated` / `-removed`, `party.contact-mechanism-added` / `-updated` / `-removed`, `party.related`, `party.unrelated`, `party.account-linked`, `party.account-unlinked`, `party.archived`, `party.restored` and `party.merged`; and, of a profile, `party.customer-profile-set`, `party.supplier-profile-set`, `party.credit-hold-placed` and `party.credit-hold-released`. `party.updated` names the fields that changed. A payload carries ids, never a name, an address or a contact detail: a subscriber that needs one loads the party.

## Storing parties in SQL (`./Sql`)

`Sql.layer` provides the `PartyRepository` and the `ProfileRepository` over Postgres, SQLite or Cloudflare D1, in place of the two `layerMemory`s; the rest of the program stays as it is. It needs a `SqlClient`, its `Dialect` and [`SqlUnitOfWork.layer()`](../sql/repositories-and-unit-of-work.md). Give `Sql.module` to [`Migrator.run`](../sql/migrations.md) with `Foundation.module`, whose outbox takes the events.

```ts skip-type-checking
yield * Migrator.run([Foundation.module, Sql.module]);

const layer = Parties.layer.pipe(
  Layer.provide([Sql.layer, EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())), …rest]),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(database),
);
```

| Table (with the `effect_biz_` prefix) | Holds |
| --- | --- |
| `parties` | a row for each party; its details, addresses and other lists are JSON |
| `party_lookups` | a row for each thing a party is found by: its names, roles, tags, identifiers, accounts, email addresses, phone numbers and relationships |
| `customer_profiles`, `supplier_profiles` | a row for each profile |

- **`party_lookups` is derived.** Each write of a party replaces its rows in the same batch, in the form `find` compares: names and email addresses in lower case, phone numbers as `phoneKey`. Read it, but write a party only through `Parties`.
- **One party for each identifier and account.** A unique index on `party_lookups` holds this when two commands commit at once: the second runs again, and fails with `AlreadyExists`.
- **Name search reads every name of the tenant**, on every dialect. The other conditions use an index. For a tenant with very many parties on Postgres, add a trigram index of your own, which `search` then uses:

  ```sql
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX ON effect_biz_party_lookups USING gin (value gin_trgm_ops) WHERE kind = 'name';
  ```

- **[Extension filters](../core/extensions.md)** use a GIN index on Postgres; SQLite and D1 read the tenant's parties.
- **Personal data** is in both `parties` and `party_lookups`.

## Web APIs (`./HttpApi` and `./Rpc`)

Both services are served over [JSON:API and RPC](../core/api.md), with the same commands. `HttpApi.PartyGroup` needs `@thomasfosterau/effect-jsonapi`, an optional peer. `Rpc.PartyRpcs` has the prefix `parties.`: `parties.party.merge`, `parties.customer-profile.set`.

```ts
import { Effect, Layer, Option } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApi, HttpApiBuilder } from "effect/http-api";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Idempotency from "@thomasfosterau/effect-jsonapi/Idempotency";
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as PartiesHttpApi from "@thomasfosterau/effect-biz/party/HttpApi";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";

// The host's API, with the parties among its groups.
const HostApi = HttpApi.make("host").add(PartiesHttpApi.PartyGroup);

const services = Layer.merge(Parties.layer, Profiles.layer).pipe(
  Layer.provide([
    PartyRepository.layerMemory,
    ProfileRepository.layerMemory,
    Company.layerMemory,
    UnitOfWork.layerMemory,
    EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
    Localisation.layerDefault,
    Extension.layerEmpty,
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provide(Id.layer),
);

// One caller for every request. A real host works it out from each request's headers.
const ana = Auth.Entity.ref("User", "ana");
const caller = {
  tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
  companyId: Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
  actor: Authorization.toActor(ana),
  principal: ana,
};

const PartiesLive = HttpApiBuilder.group(HostApi, "parties", (handlers) =>
  handlers.handleAll(PartiesHttpApi.partyHandlers),
).pipe(
  HttpRouter.provideRequest(services),
  Layer.provideMerge(
    Layer.merge(JsonApi.layer, JsonApi.layerIdempotency(Idempotency.memoryStore())),
  ),
  Layer.provide(Api.layerCaller(caller)),
  Layer.provideMerge(services), // for the in-process client below; a served API doesn't need it
);

const program = Effect.gen(function* () {
  const { parties } = yield* Testing.httpClient(HostApi, ["parties"]);
  const details = new Party.Person({
    givenName: "Sam",
    familyName: Option.some("Lee"),
    preferredName: Option.none(),
  });
  const { data: sam } = yield* parties["party.create"]({
    headers: {},
    payload: { data: { type: "parties", attributes: { details } } },
  });

  // An action's input is in the document's `meta`, with the version it was decided on.
  yield* parties["party.add-contact-mechanism"]({
    headers: {},
    params: { id: sam.id },
    payload: { meta: { kind: "email", value: "sam@example.com", version: sam.meta?.version ?? 1 } },
  });
  const found = yield* parties["party.search"]({
    payload: { meta: { query: {}, page: {}, holding: { email: "sam@example.com" } } },
  });
  return found.data.map(({ attributes }) => attributes.displayName);
});

Effect.runPromise(program.pipe(Effect.provide(PartiesLive), Effect.scoped)).then(console.log); // ["Sam Lee"]
```

| HTTP | Does |
| --- | --- |
| `POST /parties`, `GET /parties/{id}`, `PATCH /parties/{id}`, `GET /parties` | `create`, `get`, `update`, `find` |
| `POST /parties/search`, `POST /parties/find-duplicates` | `find` and `findDuplicates`, with what they look for in the body |
| `POST /parties/{id}/{action}` | Each other command: `add-role`, `update-address`, `relate`, `link-account`, `archive`, `merge` and so on |
| `GET /parties/{id}/snapshot?purpose=billing` | `snapshot` |
| `GET /customer-profiles`, `GET /customer-profiles/{id}` | The profiles, by `filter[companyId]`, `filter[partyId]` and `filter[onCreditHold]` |
| `POST /customer-profiles/{id}/set`, `/place-on-credit-hold`, `/release-credit-hold` | The commands on one. `/supplier-profiles` has the same, but no hold |

- **The caller's principal.** Name it in what `Api.RequestContext` returns, as the services authorise each command themselves.
- **Personal data stays out of URLs**, which end up in access logs. `GET /parties` filters by `kind`, `role`, `tag`, `relatedTo`, `mergedInto`, and `accountType` with `accountId`. To look for an email address, a phone number or an identifier, use `POST /parties/search`, whose next page is `meta.nextCursor`. `searchText` and `filter[displayName]` work on both; use the search when the name is a person's.
- **Relationships** are the attribute `relatedParties` over HTTP, because JSON:API reserves the name `relationships`.
- **Versions.** Over HTTP a command on a party needs `meta.version`. Setting a profile may leave it out, as the first time there is none, and so may every command over RPC: it then applies to whatever is stored.
- **A merged party.** `GET /parties/{id}` answers with the survivor, whose `id` differs from the one asked for.
- **Retries.** Creating a party, adding an address or a contact mechanism, and merging take an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.
- **Unknown names** in a request's body are refused, so a misspelt condition or version is never ignored.
- **Extension fields** can be read and written, but not filtered by: a condition is made from the extension's definition, in the host's own code.
