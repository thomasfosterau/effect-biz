/** What a party's commands decide, whoever stores it. */
import { it } from "@effect/vitest";
import * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import * as Currency from "../../src/Currency.ts";
import * as Id from "../../src/Id.ts";
import * as Identifier from "../../src/Identifier.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Commands from "../../src/party/internal/commands.ts";
import * as ProfileCommands from "../../src/party/internal/profileCommands.ts";
import * as Party from "../../src/party/Party.ts";
import * as Profile from "../../src/party/Profile.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { address, as, newParty, organisation, person, tenant, withFields } from "./fixtures.ts";

const at = DateTime.makeUnsafe("2026-03-02T09:00:00Z");
const partyId = (last: number) => Party.PartyId.make(`0190a6e4-1c2d-7abc-8def-0000000000d${last}`);
const addressId = (last: number) =>
  Party.PartyAddressId.make(`0190a6e4-1c2d-7abc-8def-0000000000a${last}`);
const contactId = (last: number) =>
  Party.ContactMechanismId.make(`0190a6e4-1c2d-7abc-8def-0000000000b${last}`);

/** Runs commands in turn from a state, and gives the last state and the events they recorded. */
const decideAll = <
  Name extends string,
  K,
  S,
  Event extends Aggregate.Tagged,
  C extends Aggregate.Tagged,
  E,
>(
  aggregate: Aggregate.Aggregate<Name, K, S, Event, C, E>,
  id: K,
  state: S,
  commands: ReadonlyArray<C>,
) =>
  Effect.reduce(
    commands,
    () => ({ state, events: Array.empty<string>() }),
    (current, command) =>
      Effect.map(
        Aggregate.decide(aggregate, id, command, Option.some(current.state), {
          at,
          actor: Option.some("test"),
          tenant: Option.some<string>(tenant),
        }),
        (decision) =>
          Decision.isUnchanged(decision)
            ? current
            : {
                state: decision.state,
                events: Array.appendAll(
                  current.events,
                  Array.map(decision.events, ({ _tag }) => _tag.replace("party.", "")),
                ),
              },
      ),
  );

/** A party with the fields given, at version 1. */
const partyWith = (fields: Parameters<typeof withFields>[1]) =>
  Effect.map(newParty(), (party) => withFields(party, fields)).pipe(
    Effect.provideService(Id.IdGenerator, { next: Effect.succeed(partyId(1)) }),
    as("ana"),
  );

type Command =
  | Commands.Absorb
  | Commands.AddAddress
  | Commands.AddContactMechanism
  | Commands.AddRole
  | Commands.LinkAccount
  | Commands.MergeInto
  | Commands.Relate
  | Commands.RemoveAddress
  | Commands.RemoveContactMechanism
  | Commands.RemoveRole
  | Commands.Repoint
  | Commands.UnlinkAccount
  | Commands.Unrelate
  | Commands.Update
  | Commands.UpdateAddress
  | Commands.UpdateContactMechanism;

/** What commands make of a party, and the events they record. */
const after = (party: Party.Party, ...commands: ReadonlyArray<Command>) =>
  Effect.map(
    decideAll(Commands.aggregate, party.id, Commands.entity.toInstance(party, tenant), commands),
    ({ state, events }) => ({ next: Commands.entity.fromInstance(state, 2n), events }),
  );

const contactOf = (id: Party.PartyId, title?: string) =>
  new Party.Relationship({
    kind: "contact-of",
    partyId: id,
    role: Option.none(),
    title: Option.fromUndefinedOr(title),
  });
const taxNumber = (value: string) => new Identifier.Identifier({ scheme: "AU.TEST", value });
const account = { type: "User", id: "u1" };
const sam = { displayName: "Sam Lee", details: person("Sam", "Lee") };

/** The ids of what leads its kind or type. */
const leaders = (party: Party.Party) => [
  ...Array.map(
    Array.filter(party.addresses, (each) => each.isDefault),
    ({ id }) => id,
  ),
  ...Array.map(
    Array.filter(party.contactMechanisms, (each) => each.isPreferred),
    ({ id }) => id,
  ),
];

describe("a party", () => {
  it.effect("always has one default address of a type it has any of", () =>
    Effect.gen(function* () {
      const billing = (line: string, makeDefault = false) =>
        ({ type: "billing", address: address(line), makeDefault }) as const;
      const add = (last: number, makeDefault = false) =>
        new Commands.AddAddress({
          id: addressId(last),
          input: billing(`${last} First St`, makeDefault),
        });
      const party = yield* partyWith({});
      const two = yield* after(party, add(1), add(2));
      expect(leaders(two.next)).toEqual([addressId(1)]);
      const chosen = yield* after(two.next, add(3, true));
      expect(leaders(chosen.next)).toEqual([addressId(3)]);
      const moved = yield* after(
        chosen.next,
        new Commands.UpdateAddress({
          id: addressId(3),
          input: { type: "postal", address: address("3 First St") },
        }),
      );
      expect(leaders(moved.next)).toEqual([addressId(1), addressId(3)]);
      const removed = yield* after(
        moved.next,
        new Commands.RemoveAddress({ id: addressId(1) }),
        new Commands.RemoveAddress({ id: addressId(3) }),
      );
      expect(leaders(removed.next)).toEqual([addressId(2)]);
      expect(removed.events).toEqual(["address-removed", "address-removed"]);
      expect(
        yield* Effect.flip(after(party, new Commands.RemoveAddress({ id: addressId(1) }))),
      ).toMatchObject({ _tag: "NotFound", entity: "PartyAddress" });
    }),
  );

  it.effect("always has one preferred way of each kind to reach it", () =>
    Effect.gen(function* () {
      const email = (value: string, makePreferred = false) =>
        ({ kind: "email", value, makePreferred }) as const;
      const { next, events } = yield* after(
        yield* partyWith({}),
        new Commands.AddContactMechanism({ id: contactId(1), input: email("a@example.com") }),
        new Commands.AddContactMechanism({ id: contactId(2), input: email("b@example.com", true) }),
        new Commands.UpdateContactMechanism({ id: contactId(2), input: email("c@example.com") }),
        new Commands.AddContactMechanism({
          id: contactId(3),
          input: { kind: "phone", value: "02 5550 1234" },
        }),
      );
      expect(leaders(next)).toEqual([contactId(2), contactId(3)]);
      expect(events).toHaveLength(4);
      const without = yield* after(next, new Commands.RemoveContactMechanism({ id: contactId(2) }));
      expect(leaders(without.next)).toEqual([contactId(1), contactId(3)]);
    }),
  );

  it.effect("records nothing for a command that changes nothing", () =>
    Effect.gen(function* () {
      const party = yield* partyWith({
        ...sam,
        roles: ["contact"],
        accounts: [account],
        relationships: [contactOf(partyId(2))],
      });
      const { next, events } = yield* after(
        party,
        new Commands.AddRole({ role: "contact" }),
        new Commands.RemoveRole({ role: "supplier" }),
        new Commands.LinkAccount({ account }),
        new Commands.UnlinkAccount({ account: { type: "User", id: "u2" } }),
        new Commands.Relate({ relationship: contactOf(partyId(2)) }),
        new Commands.Unrelate({ kind: "parent-of", partyId: partyId(2) }),
        new Commands.Repoint({ mergedIds: [partyId(3)], survivorId: partyId(4) }),
        new Commands.Update({ input: { displayName: "Sam Lee" }, publishable: {} }),
      );
      expect(events).toEqual([]);
      expect(next.relationships).toEqual(party.relationships);
    }),
  );

  it.effect("is shown by its new name unless it was given one to be shown by", () =>
    Effect.gen(function* () {
      const renamed = new Commands.Update({
        input: { details: organisation("Acme Pty Ltd", "Acme") },
        publishable: {},
      });
      const own = yield* after(
        yield* partyWith({ displayName: "Example Pty Ltd" }),
        renamed,
        new Commands.AddRole({ role: "customer" }),
        new Commands.RemoveRole({ role: "customer" }),
      );
      expect(own.next).toMatchObject({ displayName: "Acme", roles: [] });
      expect(own.events).toEqual(["updated", "role-added", "role-removed"]);
      const given = yield* after(yield* partyWith({ displayName: "The example" }), renamed);
      expect(given.next.displayName).toBe("The example");
    }),
  );

  it.effect("is given and loses tags, identifiers and extensions, each once", () =>
    Effect.gen(function* () {
      const { next, events } = yield* after(
        yield* partyWith({ extensions: { "acme.a": 1, "acme.b": 1 } }),
        new Commands.Update({
          input: {
            displayName: "Shown",
            tags: ["vip", "vip"],
            identifiers: [taxNumber("123456"), taxNumber("123456")],
            extensions: { "acme.c": 3 },
            removeExtensions: ["acme.a"],
          },
          publishable: {},
        }),
      );
      expect(next).toMatchObject({ displayName: "Shown", tags: ["vip"] });
      expect(next.identifiers).toEqual([taxNumber("123456")]);
      expect(next.extensions).toEqual({ "acme.b": 1, "acme.c": 3 });
      expect(events).toEqual(["updated"]);
    }),
  );

  it.effect("holds one relationship of a kind to a party, also once that one was merged", () =>
    Effect.gen(function* () {
      const { next, events } = yield* after(
        yield* partyWith({ ...sam, relationships: [contactOf(partyId(2))] }),
        new Commands.Relate({ relationship: contactOf(partyId(2), "Buyer") }),
        new Commands.Relate({ relationship: contactOf(partyId(3)) }),
        new Commands.Repoint({ mergedIds: [partyId(3)], survivorId: partyId(2) }),
      );
      expect(next.relationships).toEqual([contactOf(partyId(2), "Buyer")]);
      expect(events).toEqual(["related", "related", "unrelated", "related"]);
      const alone = yield* after(
        next,
        new Commands.Unrelate({ kind: "contact-of", partyId: partyId(2) }),
      );
      expect(alone.next.relationships).toEqual([]);
    }),
  );

  it.effect("is not related to itself, keeps its kind, and has an account only if a person", () =>
    Effect.gen(function* () {
      const acme = yield* partyWith({});
      const refusals = yield* Effect.forEach(
        [
          new Commands.Relate({ relationship: contactOf(acme.id) }),
          new Commands.Update({ input: { details: sam.details }, publishable: {} }),
          new Commands.LinkAccount({ account }),
        ],
        (command) => Effect.flip(after(acme, command)),
        { concurrency: 1 },
      );
      expect(refusals).toMatchObject([
        { code: "party.related-to-itself" },
        { code: "party.kind-fixed" },
        { code: "party.account-needs-person" },
      ]);
      const linked = yield* after(
        yield* partyWith(sam),
        new Commands.LinkAccount({ account }),
        new Commands.UnlinkAccount({ account }),
      );
      expect(linked.events).toEqual(["account-linked", "account-unlinked"]);
    }),
  );

  it.effect("takes each thing once from those merged into it, which keep nothing", () =>
    Effect.gen(function* () {
      const at1 = Commands.toAddress(
        addressId(1),
        { type: "billing", address: address("1 First St") },
        true,
      );
      const same = Commands.toAddress(
        addressId(2),
        { type: "billing", address: address("1 First St") },
        true,
      );
      const other = Commands.toAddress(addressId(3), {
        type: "billing",
        address: address("2 Second St"),
      });
      const phone = (last: number, value: string) =>
        Commands.toContactMechanism(contactId(last), { kind: "phone", value }, true);
      const kept = yield* partyWith({
        addresses: [at1],
        contactMechanisms: [phone(1, "02 5550 1234")],
        roles: ["customer"],
        extensions: { "acme.a": 1, "acme.b": 1 },
      });
      const twin = new Party.Party({
        ...fieldsOf(kept),
        id: partyId(2),
        displayName: "Twin",
        details: organisation("Twin Pty Ltd"),
        addresses: [same, other],
        contactMechanisms: [phone(2, "(02) 5550-1234")],
        roles: ["supplier"],
        identifiers: [taxNumber("123456")],
        relationships: [contactOf(kept.id), contactOf(partyId(3))],
        extensions: { "acme.b": 2, "acme.c": 2 },
      });
      const { next, events } = yield* after(
        kept,
        new Commands.Absorb({
          merged: [twin],
          choices: { displayName: twin.id, extensions: twin.id },
          publishable: ["acme.c"],
        }),
      );
      expect(next).toMatchObject({
        displayName: "Twin",
        details: { legalName: "Example Pty Ltd" },
        roles: ["customer", "supplier"],
        identifiers: [taxNumber("123456")],
        relationships: [contactOf(partyId(3))],
        extensions: { "acme.a": 1, "acme.b": 2, "acme.c": 2 },
      });
      expect(Array.map(next.addresses, ({ id }) => id)).toEqual([addressId(1), addressId(3)]);
      expect(leaders(next)).toEqual([addressId(1), contactId(1)]);
      expect(events).toEqual(["merged"]);
      // A profile that named the twin's address is given the one kept for it.
      expect(Commands.mergedAddressId([kept, twin], addressId(2))).toBe(addressId(1));
      expect(Commands.mergedAddressId([kept, twin], addressId(9))).toBe(addressId(9));

      const emptied = yield* after(twin, new Commands.MergeInto({ survivorId: kept.id }));
      expect(emptied.next).toMatchObject({
        mergedInto: Option.some(kept.id),
        addresses: [],
        contactMechanisms: [],
        relationships: [],
        identifiers: [],
      });
      expect(yield* Commands.ensureNotMerged(kept, "addRole")).toBe(kept);
      expect(yield* Effect.flip(Commands.ensureNotMerged(emptied.next, "addRole"))).toMatchObject({
        from: "merged",
        command: "addRole",
      });
    }),
  );
});

describe("the terms of a company's customer", () => {
  it.effect("are replaced but for the credit hold, and recorded only when they change", () =>
    Effect.gen(function* () {
      const companyId = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1");
      const { audit, id: owner } = yield* partyWith({});
      const shared = {
        id: Profile.profileIdOf(companyId, owner),
        companyId,
        partyId: owner,
        audit,
      };
      const customer = new Profile.CustomerProfile({
        ...shared,
        ...ProfileCommands.customerTerms({ group: "wholesale" }),
        onCreditHold: false,
      });
      const set = (input: Profile.CustomerInput) => new ProfileCommands.SetCustomer({ input });
      const { state, events } = yield* decideAll(
        ProfileCommands.customerAggregate,
        customer.id,
        ProfileCommands.customerEntity.toInstance(customer, tenant),
        [
          set({ group: "wholesale" }),
          new ProfileCommands.ReleaseHold(),
          new ProfileCommands.PlaceHold(),
          new ProfileCommands.PlaceHold(),
          set({ currency: Currency.make("AUD") }),
        ],
      );
      expect(events).toEqual(["credit-hold-placed", "customer-profile-set"]);
      expect(state.fields).toMatchObject({ onCreditHold: true, group: Option.none() });

      const supplier = new Profile.SupplierProfile({
        ...shared,
        ...ProfileCommands.supplierTerms({ leadTimeDays: 5 }),
      });
      const supplied = yield* decideAll(
        ProfileCommands.supplierAggregate,
        supplier.id,
        ProfileCommands.supplierEntity.toInstance(supplier, tenant),
        [
          new ProfileCommands.SetSupplier({ input: { leadTimeDays: 5 } }),
          new ProfileCommands.SetSupplier({ input: { leadTimeDays: 7 } }),
        ],
      );
      expect(supplied.events).toEqual(["supplier-profile-set"]);
    }),
  );
});
