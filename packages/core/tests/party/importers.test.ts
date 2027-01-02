import { layer } from "@effect/vitest";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as ContactImporter from "@thomasfosterau/effect-biz/party/ContactImporter";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyAddressImporter from "@thomasfosterau/effect-biz/party/PartyAddressImporter";
import * as PartyImporter from "@thomasfosterau/effect-biz/party/PartyImporter";
import * as ProfileImporter from "@thomasfosterau/effect-biz/party/ProfileImporter";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import { as, money } from "../catalogue/fixtures.ts";
import { read, saved, wrongWith } from "../importing.fixtures.ts";
import { implementationOf, StandIn } from "../provider.fixtures.ts";

const services = Layer.mergeAll(
  Layer.effect(
    Parties.Parties,
    Effect.map(implementationOf<Parties.Service>("Parties"), (parties) =>
      Parties.Parties.of({
        ...parties,
        create: parties.create,
        get: parties.get,
        update: parties.update,
        addRole: parties.addRole,
        addContact: parties.addContact,
        addContactMechanism: parties.addContactMechanism,
        relate: parties.relate,
        updateAddress: parties.updateAddress,
        findDuplicates: parties.findDuplicates,
        // A provider knows a part of an address by its own name.
        addAddress: (...given) =>
          given[1].address.country === "ZZ"
            ? Effect.fail(BizError.invalid(["addresses", "postcode"], "It is no postcode"))
            : parties.addAddress(...given),
      }),
    ),
  ),
  Layer.effect(
    Profiles.Profiles,
    Effect.map(implementationOf<Profiles.Service>("Profiles"), Profiles.Profiles.of),
  ),
).pipe(Layer.provideMerge(StandIn.layer));

const uuid = (last: number) => `0190a6e4-1c2d-7abc-8def-00000000000${last}`;
const [id, other, third] = [uuid(1), uuid(2), uuid(3)] as const;

const organisation = new Party.Organisation({ legalName: "Acme", tradingNames: [] });
const person = new Party.Person({
  givenName: "Jo",
  familyName: Option.some("Roy"),
  preferredName: Option.none(),
});

/** What a party has, where nothing else matters. */
const stored = {
  id,
  details: organisation,
  roles: ["customer"],
  tags: ["vip"],
  identifiers: [{ scheme: "XX.ONE", value: "1" }],
  contactMechanisms: [],
  addresses: [],
  relationships: [],
};

/** The records that a row may be, of these. */
const matchesOf = (
  importer: Importer.Importer,
  cells: Importer.Cells,
  found: ReadonlyArray<{ readonly id: string; readonly details: Party.Details }>,
) =>
  StandIn.answering(Array.map(found, (party) => ({ party }))).pipe(
    Effect.andThen(Effect.fromResult(read(importer, cells))),
    Effect.flatMap((reading) => reading.match({ organisation: third }).pipe(as("ana"))),
  );

layer(services)("importers of customers and suppliers", (it) => {
  const address = { address1: "1 High St", address2: "Level 2", postcode: "3000", country: "AU" };

  describe("parties", () => {
    const row = { id: "C1", legalName: "Acme" };

    it.effect("makes a party with all that a row says", () =>
      Effect.gen(function* () {
        const importer = yield* PartyImporter.parties;
        const cells = {
          ...row,
          tradingName: "Ace",
          roles: "customer; supplier",
          tags: "vip",
          identifierScheme: "XX.ONE",
          identifier: "1",
          ...address,
        };
        const made = yield* saved(importer, cells, { answer: { id }, isNew: true });
        expect(made.given).toMatchObject([
          {
            details: { legalName: "Acme", tradingNames: ["Ace"] },
            roles: ["customer", "supplier"],
            tags: ["vip"],
            identifiers: [{ scheme: "XX.ONE", value: "1" }],
            addresses: [
              {
                type: "billing",
                address: { lines: ["1 High St", "Level 2"], postcode: Option.some("3000") },
              },
            ],
          },
        ]);
        expect(wrongWith(importer, { ...row, identifier: "1" })).toEqual(["identifierScheme"]);
        expect(wrongWith(importer, { ...row, postcode: "3000" })).toEqual(["address1", "country"]);
      }),
    );

    it.effect("adds what a party has not, and replaces an identifier of the same scheme", () =>
      Effect.gen(function* () {
        const importer = yield* PartyImporter.parties;
        const cells = {
          ...row,
          roles: "customer; supplier",
          tags: "new",
          identifierScheme: "XX.ONE",
          identifier: "2",
          addressType: "shipping",
          ...address,
        };
        const changed = yield* saved(importer, cells, { answer: stored });
        expect(changed.asked).toEqual([
          "Parties.get",
          "Parties.update",
          "Parties.addRole",
          "Parties.addAddress",
        ]);
        expect(changed.given[1]).toMatchObject({ type: "shipping", makeDefault: true });
        const named = yield* saved(
          importer,
          { ...row, tags: "new", identifierScheme: "XX.ONE", identifier: "2" },
          { answer: stored },
        );
        expect(named.given[1]).toMatchObject({
          identifiers: [{ scheme: "XX.ONE", value: "2" }],
          tags: ["vip", "new"],
        });
      }),
    );

    it.effect("is like no person where it is an organisation, nor the other way", () =>
      Effect.gen(function* () {
        const parties = yield* PartyImporter.parties;
        const contacts = yield* ContactImporter.contacts;
        const found = [
          { id, details: organisation },
          { id: other, details: person },
        ];
        expect(yield* matchesOf(parties, row, found)).toEqual([id]);
        const jo = { id: "P1", organisation: "C1", givenName: "Jo" };
        expect(yield* matchesOf(contacts, jo, found)).toEqual([other]);
      }),
    );
  });

  describe("addresses", () => {
    const row = { id: "A1", party: "C1", ...address };

    it.effect("gives the id of the address that it added, and names a fault by its column", () =>
      Effect.gen(function* () {
        const importer = yield* PartyAddressImporter.addresses;
        yield* StandIn.answering({ ...stored, addresses: [{ id: other }, { id: third }] });
        const reading = yield* Effect.fromResult(read(importer, { ...row, label: "Shop" }));
        expect(yield* reading.create({ party: id }).pipe(as("ana"))).toBe(third);

        const refused = yield* Effect.flip(
          saved(
            importer,
            { ...row, country: "ZZ" },
            { ids: { party: id }, answer: {}, isNew: true },
          ),
        );
        expect(refused).toMatchObject({ issues: [{ path: ["postcode"] }] });
      }),
    );

    it.effect("leaves the type and the label that the file has no column for", () =>
      Effect.gen(function* () {
        const importer = yield* PartyAddressImporter.addresses;
        const before = { id, type: "billing", label: Option.some("Shop") };
        const how = { ids: { party: other }, answer: { ...stored, addresses: [before] } };
        const kept = yield* saved(importer, row, how);
        expect(kept.given[2]).toMatchObject({ type: "billing", label: "Shop", makeDefault: false });
        const cleared = yield* saved(
          importer,
          { ...row, type: "", label: "", isDefault: "yes" },
          how,
        );
        expect(cleared.given[2]).toMatchObject({ type: "shipping", makeDefault: true });
        expect(cleared.given[2]).not.toHaveProperty("label");
      }),
    );
  });

  describe("contacts", () => {
    const row = { id: "P1", organisation: "C1", givenName: "Jo" };
    const ids = { organisation: other };

    it.effect("adds a person to an organisation, and keeps what the file says nothing of", () =>
      Effect.gen(function* () {
        const importer = yield* ContactImporter.contacts;
        const made = yield* saved(
          importer,
          { ...row, role: "buyer", phone: "02 5550 1234" },
          { ids, answer: { person: { id } }, isNew: true },
        );
        expect(made.given).toMatchObject([
          {
            organisation: other,
            role: "buyer",
            person: { contactMechanisms: [{ kind: "phone", value: "02 5550 1234" }] },
          },
        ]);

        const relation = {
          kind: "contact-of",
          partyId: other,
          role: Option.some("buyer"),
          title: Option.some("Head"),
        };
        const answer = { ...stored, details: person, relationships: [relation] };
        const changed = yield* saved(
          importer,
          { ...row, title: "", email: "jo@example.com" },
          { ids, answer },
        );
        expect(changed.asked).toEqual([
          "Parties.get",
          "Parties.update",
          "Parties.addContactMechanism",
          "Parties.relate",
        ]);
        expect(changed.given[1]).toEqual({ kind: "contact-of", partyId: other, role: "buyer" });
      }),
    );
  });

  describe("terms of trade", () => {
    const row = { party: "C1" };
    const ids = { party: other };
    const nothing = Option.none();
    const savedAs = `${third}.${other}`;

    it.effect("keeps a customer's terms that the file has no column for", () =>
      Effect.gen(function* () {
        const importer = yield* ProfileImporter.customerProfiles;
        const answer = {
          id: savedAs,
          billingAddressId: Option.some(third),
          shippingAddressId: nothing,
          currency: Option.some("AUD"),
          creditLimit: Option.some(money("100")),
          salesRepId: nothing,
          group: Option.some("trade"),
          shouldShipComplete: nothing,
          invoicing: nothing,
          shippingMethod: Option.some("road"),
          paymentTerms: Option.some("NET30"),
          taxTreatment: nothing,
          accountCategory: Option.some("related-party"),
        };
        const kept = { billingAddressId: third, currency: "AUD", creditLimit: money("100") };
        const changed = yield* saved(
          importer,
          { ...row, group: "retail", paymentTerms: "", salesRep: "E1", shippingMethod: "express" },
          { ids: { ...ids, salesRep: id }, answer, savedAs },
        );
        expect(changed.given[2]).toEqual({
          ...kept,
          group: "retail",
          salesRepId: id,
          shippingMethod: "express",
          accountCategory: "related-party",
        });

        // An empty cell of a row that is new here clears nothing that was set by hand.
        const joined = yield* saved(
          importer,
          { ...row, group: "", currency: "AUD", creditLimit: "250" },
          { ids, answer, isNew: true },
        );
        expect(joined.given[2]).toEqual({
          ...kept,
          creditLimit: money("250"),
          group: "trade",
          shippingMethod: "road",
          paymentTerms: "NET30",
          accountCategory: "related-party",
        });
        expect(wrongWith(importer, { ...row, creditLimit: "5" })).toEqual(["currency"]);
        expect(wrongWith(importer, { ...row, currency: "AUD", creditLimit: "-5" })).toEqual([
          "creditLimit",
        ]);
      }),
    );

    it.effect("sets a supplier's terms over those there were", () =>
      Effect.gen(function* () {
        const importer = yield* ProfileImporter.supplierProfiles;
        const answer = {
          id: savedAs,
          remittanceAddressId: nothing,
          currency: nothing,
          leadTimeDays: Option.some(9),
          minimumOrder: nothing,
          category: Option.some("beans"),
          paymentTerms: nothing,
          taxTreatment: nothing,
          accountCategory: Option.some("freight"),
        };
        const cells = {
          ...row,
          currency: "AUD",
          minimumOrder: "50",
          category: "",
          accountCategory: "stock",
        };
        const changed = yield* saved(importer, cells, { ids, answer, savedAs });
        expect(changed.given[2]).toEqual({
          currency: "AUD",
          minimumOrder: money("50"),
          leadTimeDays: 9,
          accountCategory: "stock",
        });
        const made = yield* saved(importer, cells, { ids, answer, isNew: true });
        expect(made.given[2]).toMatchObject({ category: "beans" });
      }),
    );

    it.effect("places a credit hold, and releases it", () =>
      Effect.gen(function* () {
        const importer = yield* ProfileImporter.creditHolds;
        const asked = (onCreditHold: string, isNew: boolean) =>
          Effect.map(
            saved(
              importer,
              { ...row, onCreditHold },
              { ids, answer: { id: savedAs }, savedAs, isNew },
            ),
            (each) => each.asked,
          );
        expect(yield* asked("yes", true)).toEqual(["Profiles.placeOnCreditHold"]);
        expect(yield* asked("no", false)).toEqual(["Profiles.releaseCreditHold"]);
      }),
    );
  });
});
