import { expect } from "vite-plus/test";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Query from "@thomasfosterau/effect-biz/Query";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import {
  newParty,
  organisation,
  otherTenant,
  person,
  tenant,
  withFields,
} from "../../../core/tests/party/fixtures.ts";
import { isPartyOf } from "./matching.ts";
import { PartyStores } from "../../src/party/internal/stores.ts";
import { type Store, suite } from "./stores.ts";

const parties = {
  repository: PartyStores.from("parties"),
  make: newParty(),
  change: (party: Party.Party) => withFields(party, { displayName: "Renamed" }),
};

/** The ids and terms both kinds of profile have. */
const newProfile = Effect.fn("newProfile")(function* () {
  const companyId = yield* Id.generate(Tenancy.CompanyId);
  const partyId = yield* Id.generate(Party.PartyId);

  return {
    id: Profile.profileIdOf(companyId, partyId),
    companyId,
    partyId,
    currency: Option.some(Currency.make("AUD")),
    audit: yield* Audit.created,
  };
});

const limit = Option.some(Money.make(Decimal.make("1000.10"), Currency.make("AUD")));

const customers = {
  repository: Effect.map(PartyStores.from("profiles"), (profiles) => profiles.customers),
  make: Effect.map(
    newProfile(),
    (shared) =>
      new Profile.CustomerProfile({
        ...shared,
        creditLimit: limit,
        onCreditHold: true,
        billingAddressId: Option.none(),
        shippingAddressId: Option.none(),
        salesRepId: Option.some(shared.partyId),
        group: Option.some("wholesale"),
        shouldShipComplete: Option.some(false),
        invoicing: Option.some("on-delivery"),
        paymentTerms: Option.none(),
        taxTreatment: Option.some("export"),
        shippingMethod: Option.some("express"),
        accountCategory: Option.some("related-party"),
      }),
  ),
  change: (each: Profile.CustomerProfile) =>
    new Profile.CustomerProfile({ ...Struct.omit(each, ["onCreditHold"]), onCreditHold: false }),
};

const suppliers = {
  repository: Effect.map(PartyStores.from("profiles"), (profiles) => profiles.suppliers),
  make: Effect.map(
    newProfile(),
    (shared) =>
      new Profile.SupplierProfile({
        ...shared,
        leadTimeDays: Option.some(7),
        minimumOrder: limit,
        remittanceAddressId: Option.none(),
        category: Option.none(),
        paymentTerms: Option.some("NET30"),
        taxTreatment: Option.none(),
        accountCategory: Option.some("related-party"),
      }),
  ),
  change: (each: Profile.SupplierProfile) =>
    new Profile.SupplierProfile({
      ...Struct.omit(each, ["leadTimeDays"]),
      leadTimeDays: Option.none(),
    }),
};

/** Core's repository contract over each of the store's repositories. */
export const contractSuite = (store: Store): void => {
  suite(store)("the repository contract over parties", (it) => {
    Array.forEach(Testing.repositoryContract(parties), ({ name, run }) =>
      it.effect(name, () => run),
    );
  });
  suite(store)("the repository contract over customer profiles", (it) => {
    Array.forEach(Testing.repositoryContract(customers), ({ name, run }) =>
      it.effect(name, () => run),
    );
  });
  suite(store)("the repository contract over supplier profiles", (it) => {
    Array.forEach(Testing.repositoryContract(suppliers), ({ name, run }) =>
      it.effect(name, () => run),
    );
  });
};

const asTest = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(Actor.withActor(Actor.system("party-test")), Tenancy.withTenant(tenant));

const taxNumber = (value: string, scheme = "AU.TEST") =>
  new Identifier.Identifier({ scheme, value });

/** A contact mechanism of a party's. */
const contact = Effect.fn("contact")(function* (kind: Party.ContactKind, value: string) {
  return new Party.ContactMechanism({
    id: yield* Id.generate(Party.ContactMechanismId),
    kind,
    value,
    purpose: Option.none(),
    isPreferred: true,
  });
});

const partyWith = (fields: Parameters<typeof withFields>[1]) =>
  Effect.map(newParty(), (party) => withFields(party, fields));

/** Parties whose values a store could confuse: by case, script, `LIKE` wildcards, or one under another kind. */
const seed = Effect.fn("seed")(function* () {
  const repository = yield* PartyStores.from("parties");
  const survivor = yield* partyWith({
    displayName: "ÅNGSTRÖM 100%",
    details: organisation("Ångström Pty Ltd", "Under_score", "Quote \" \\ and 'single'"),
    roles: ["customer", "supplier"],
    tags: ["vip", "customer"],
    identifiers: [taxNumber("123456"), taxNumber("accounts@example.com", "AU.OTHER")],
    contactMechanisms: [
      yield* contact("email", "Accounts@Example.com"),
      yield* contact("phone", "+61 2 5550 1234 ext 9"),
      yield* contact("website", "https://example.com"),
    ],
  });
  const contactPerson = yield* partyWith({
    displayName: "Alex Nguyen",
    details: new Party.Person({
      ...Struct.omit(person("Alexandra", "Nguyen"), ["preferredName"]),
      preferredName: Option.some("Alex"),
    }),
    roles: ["contact"],
    tags: ["VIP"],
    contactMechanisms: [yield* contact("email", "ÄNNA@example.com")],
    relationships: [
      new Party.Relationship({
        kind: "contact-of",
        partyId: survivor.id,
        role: Option.none(),
        title: Option.none(),
      }),
    ],
    accounts: [{ type: "User", id: "u1" }],
    extensions: { "acme.loyalty": { tier: "gold" } },
  });
  const merged = yield* partyWith({ mergedInto: Option.some(survivor.id), roles: ["customer"] });
  const plain = yield* partyWith({ displayName: "100 percent" });
  const all = [survivor, contactPerson, merged, plain];
  yield* Effect.forEach(all, repository.insert, { concurrency: 1, discard: true });
  yield* repository.archive(plain.id, 1);

  return { survivor, all: yield* repository.getMany(Array.map(all, ({ id }) => id)) };
});

type QueryOf = (survivorId: Party.PartyId) => Party.PartyQuery;

/** The queries every database answers as `isPartyOf` does, and how many parties meet each. */
const queries: ReadonlyArray<readonly [label: string, query: QueryOf, count: number]> = [
  ["every party but the merged", () => ({}), 2],
  ["archived too, by name", () => ({ archived: "include", sort: [{ field: "displayName" }] }), 3],
  ["a name exactly", () => ({ eq: { displayName: "Alex Nguyen" } }), 1],
  ["a kind", () => ({ kind: "Person" }), 1],
  ["a role that is another's tag", () => ({ role: "customer" }), 1],
  ["a tag, by its case", () => ({ tag: "vip" }), 1],
  ["an identifier", () => ({ identifier: taxNumber("123456") }), 1],
  ["an identifier of another scheme", () => ({ identifier: taxNumber("123456", "AU.OTHER") }), 0],
  ["an email address in any case", () => ({ email: " ACCOUNTS@example.com " }), 1],
  ["an email address that is not ASCII", () => ({ email: "änna@example.com" }), 1],
  ["a phone number without its country code", () => ({ phone: "(02) 5550 1234" }), 1],
  ["an account", () => ({ account: { type: "User", id: "u1" } }), 1],
  ["an account of another type", () => ({ account: { type: "Bot", id: "u1" } }), 0],
  ["a party's contacts", (relatedTo) => ({ relatedTo }), 1],
  ["the parties merged into one", (mergedInto) => ({ mergedInto }), 1],
  ["a trading name", () => ({ search: "SCORE" }), 1],
  ["a name that is not ASCII", () => ({ search: "ångström" }), 1],
  ["a percent sign", () => ({ search: "100%", archived: "include" }), 1],
  ["an underscore", () => ({ search: "r_s" }), 1],
  ["quotes and a backslash", () => ({ search: "\" \\ and '" }), 1],
  ["a given and family name", () => ({ search: "alexandra n" }), 1],
  ["a blank search", () => ({ search: "  " }), 2],
  ["several conditions", (relatedTo) => ({ relatedTo, role: "contact", search: "alex" }), 1],
  ["conditions of different parties", () => ({ role: "contact", tag: "vip" }), 0],
];

/** `find`, on what `isPartyOf` defines. */
export const findSuite = (store: Store): void =>
  suite(store)("finding parties", (it) => {
    Array.forEach(queries, ([label, queryOf, count]) =>
      it.effect(`finds by ${label}`, () =>
        Effect.gen(function* () {
          const repository = yield* PartyStores.from("parties");
          const { survivor, all } = yield* seed();
          const query = queryOf(survivor.id);
          const { items } = yield* repository.find(query);
          expect(items).toHaveLength(count);
          const expected = yield* Effect.fromResult(
            Query.run(
              Array.filter(all, (party) => isPartyOf(party, query)),
              Struct.omit(query, ["search"]),
            ),
          );
          expect(items).toEqual(expected.items);
          expect(
            (yield* repository.find(query).pipe(Tenancy.withTenant(otherTenant))).items,
          ).toEqual([]);
        }).pipe(asTest),
      ),
    );

    it.effect("stops finding a party by what it no longer holds", () =>
      Effect.gen(function* () {
        const repository = yield* PartyStores.from("parties");
        const party = yield* partyWith({ tags: ["old"], identifiers: [taxNumber("123456")] });
        yield* repository.insert(party);
        yield* repository.update(withFields(party, { tags: ["new"], identifiers: [] }));
        const found = yield* Effect.forEach(
          [{ tag: "old" }, { identifier: taxNumber("123456") }, { tag: "new" }],
          (query) => Effect.map(repository.find(query), ({ items }) => items.length),
          { concurrency: 1 },
        );
        expect(found).toEqual([0, 0, 1]);
      }).pipe(asTest),
    );
  });
