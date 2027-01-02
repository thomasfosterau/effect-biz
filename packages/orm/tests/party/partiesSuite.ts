import { expect } from "vite-plus/test";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import {
  Birthday,
  Loyalty,
  address,
  as,
  organisation,
  otherTenant,
  person,
  takeEvents,
} from "../../../core/tests/party/fixtures.ts";
import { type Store, suite } from "./stores.ts";

const taxNumber = (value: string) => new Identifier.Identifier({ scheme: "AU.TEST", value });

const acme = { details: organisation("Acme Holdings Pty Ltd", "Acme") };

export const partiesSuite = (store: Store): void =>
  suite(store)("Parties", (it) => {
    it.effect("creates a party with normalised identifiers and one default of each kind", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const party = yield* parties.create({
          ...acme,
          roles: ["customer", "wholesale-partner", "customer"],
          identifiers: [taxNumber("123 456")],
          addresses: [
            { type: "billing", address: address("1 First St") },
            { type: "billing", address: address("2 Second St"), makeDefault: true },
            { type: "shipping", address: address("3 Third St") },
          ],
          contactMechanisms: [
            { kind: "email", value: "accounts@example.com" },
            { kind: "email", value: "sales@example.com" },
            { kind: "phone", value: "(02) 5550 1234" },
          ],
        });
        expect(party.displayName).toBe("Acme");
        expect(party.roles).toEqual(["customer", "wholesale-partner"]);
        expect(party.identifiers).toEqual([taxNumber("123456")]);
        expect(party.addresses.map(({ isDefault }) => isDefault)).toEqual([false, true, true]);
        expect(party.contactMechanisms.map(({ isPreferred }) => isPreferred)).toEqual([
          true,
          false,
          true,
        ]);
        expect(yield* parties.get(party.id)).toEqual(party);
        expect(party.audit.createdBy).toBe("ana");
      }).pipe(as("ana")),
    );

    it.effect("refuses invalid input at its path, storing and recording nothing", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const pathOf = (input: Party.CreateInput) =>
          parties.create(input).pipe(
            Effect.as<ReadonlyArray<string>>([]),
            Effect.catchTag("ValidationError", ({ issues }) =>
              Effect.succeed(issues.map(({ path }) => path.join("."))),
            ),
          );
        expect(yield* pathOf({ ...acme, identifiers: [taxNumber("12")] })).toEqual([
          "identifiers.0.value",
        ]);
        expect(
          yield* pathOf({
            ...acme,
            addresses: [
              { type: "postal", address: address("1 First St") },
              { type: "postal", address: address("1 First St", "20") },
            ],
          }),
        ).toEqual(["addresses.1.address.postcode"]);
        expect(
          yield* pathOf({ ...acme, contactMechanisms: [{ kind: "email", value: "nobody" }] }),
        ).toEqual(["contactMechanisms.0.value"]);
        expect(yield* pathOf({ ...acme, roles: ["Not A Role"] })).toEqual(["roles.0"]);
        expect(yield* pathOf({ ...acme, extensions: { "other.app": 1 } })).toEqual([
          "extensions.other.app",
        ]);
        expect((yield* parties.find({})).items).toEqual([]);
        expect(yield* takeEvents()).toEqual([]);
      }).pipe(as("ana")),
    );

    it.effect("keeps an identifier to one party of a tenant, archived or not", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const input = { ...acme, identifiers: [taxNumber("123456")] };
        const first = yield* parties.create(input);
        yield* parties.archive(first.id);
        const taken = new BizError.AlreadyExists({ entity: "PartyIdentifier", key: "AU.TEST" });
        expect(yield* Effect.flip(parties.create(input))).toEqual(taken);
        const second = yield* parties.create(acme);
        expect(
          yield* Effect.flip(parties.update(second.id, { identifiers: [taxNumber("123 456")] })),
        ).toEqual(taken);
        const elsewhere = yield* parties.create(input).pipe(as("ana", otherTenant));
        expect(elsewhere.identifiers).toEqual(input.identifiers);
        yield* parties.restore(first.id);
        const kept = yield* parties.update(first.id, { ...input, tags: ["vip"] });
        expect(kept.tags).toEqual(["vip"]);
      }).pipe(as("ana")),
    );

    it.effect("updates only what changes, and a derived display name follows its details", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const party = yield* parties.create(acme);
        const renamed = yield* parties.update(party.id, {
          details: organisation("Acme Holdings Pty Ltd", "Zenith"),
          tags: [],
        });
        expect(renamed.displayName).toBe("Zenith");
        const same = yield* parties.update(party.id, { displayName: "Zenith" });
        expect(same.audit.version).toBe(2);
        const chosen = yield* parties.update(party.id, { displayName: "Our Zenith" });
        const kept = yield* parties.update(party.id, { details: organisation("Nadir Pty Ltd") });
        expect([chosen.displayName, kept.displayName]).toEqual(["Our Zenith", "Our Zenith"]);
        const changed = Array.map(
          Array.filter(yield* takeEvents(), ({ type }) => type === "party.updated"),
          ({ payload, aggregate }) => [payload, aggregate.version],
        );
        expect(changed).toEqual([
          [{ partyId: party.id, changed: ["details", "displayName"], extensions: {} }, 2],
          [{ partyId: party.id, changed: ["displayName"], extensions: {} }, 3],
          [{ partyId: party.id, changed: ["details"], extensions: {} }, 4],
        ]);
        const refused = yield* Effect.flip(
          parties.update(party.id, { details: person("Sam", "Lee") }),
        );
        expect(refused).toMatchObject({ code: "party.kind-fixed" });
      }).pipe(as("ana")),
    );

    it.effect("keeps exactly one default as addresses are replaced, moved and removed", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const { id } = yield* parties.create(acme);
        const add = (type: Party.AddressType, line: string) =>
          parties.addAddress(id, { type, address: address(line) });
        yield* add("billing", "1 First St");
        yield* add("billing", "2 Second St");
        const three = yield* add("shipping", "3 Third St");
        const [first, second, third] = three.addresses.map((each) => each.id);
        const defaultsOf = (party: Party.Party) =>
          Record.fromEntries(
            Array.map(
              Array.filter(party.addresses, ({ isDefault }) => isDefault),
              (each) => [each.type, each.id] as const,
            ),
          );
        expect(defaultsOf(three)).toEqual({ billing: first, shipping: third });
        const firstId = yield* Effect.fromNullishOr(first);
        // Moved among shipping addresses, the billing default leaves its place behind.
        const moved = yield* parties.updateAddress(id, firstId, {
          type: "shipping",
          address: address("1 First St"),
        });
        expect(defaultsOf(moved)).toEqual({ billing: second, shipping: third });
        const chosen = yield* parties.updateAddress(id, firstId, {
          type: "shipping",
          address: address("1 First St"),
          makeDefault: true,
        });
        expect(defaultsOf(chosen)).toEqual({ billing: second, shipping: first });
        const removed = yield* parties.removeAddress(id, firstId);
        expect(defaultsOf(removed)).toEqual({ billing: second, shipping: third });
        expect(yield* Effect.flip(parties.removeAddress(id, firstId))).toEqual(
          new BizError.NotFound({ entity: "PartyAddress", id: firstId }),
        );
      }).pipe(as("ana")),
    );

    it.effect("relates parties of one tenant, once per kind, and never a party to itself", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const company = yield* parties.create(acme);
        const sam = yield* parties.create({ details: person("Sam", "Lee") });
        const stranger = yield* parties
          .create({ details: person("Kim", "Fox") })
          .pipe(as("ana", otherTenant));
        const relate = (partyId: Party.PartyId, title?: string) =>
          parties.relate(sam.id, {
            kind: "contact-of",
            partyId,
            role: "manager",
            ...(title && { title }),
          });
        yield* relate(company.id);
        const titled = yield* relate(company.id, "Head of Operations");
        expect(titled.relationships).toEqual([
          new Party.Relationship({
            kind: "contact-of",
            partyId: company.id,
            role: Option.some("manager"),
            title: Option.some("Head of Operations"),
          }),
        ]);
        expect((yield* parties.find({ relatedTo: company.id })).items).toEqual([titled]);
        expect(yield* Effect.flip(relate(sam.id))).toMatchObject({
          code: "party.related-to-itself",
        });
        expect(yield* Effect.flip(relate(stranger.id))).toEqual(
          new BizError.NotFound({ entity: "Party", id: stranger.id }),
        );
        const alone = yield* parties.unrelate(sam.id, "contact-of", company.id);
        expect(alone.relationships).toEqual([]);
      }).pipe(as("ana")),
    );

    it.effect("links an account to one person of a tenant, and only to a person", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const account = { type: "User", id: "u1" };
        const sam = yield* parties.create({ details: person("Sam", "Lee") });
        const kim = yield* parties.create({ details: person("Kim", "Fox") });
        const company = yield* parties.create(acme);
        yield* parties.linkAccount(sam.id, account);
        const again = yield* parties.linkAccount(sam.id, account);
        expect([again.accounts, again.audit.version]).toEqual([[account], 2]);
        expect((yield* parties.find({ account })).items).toEqual([again]);
        yield* parties.archive(sam.id);
        expect(yield* Effect.flip(parties.linkAccount(kim.id, account))).toEqual(
          new BizError.AlreadyExists({ entity: "PartyAccount", key: "User" }),
        );
        expect(
          yield* Effect.flip(parties.linkAccount(company.id, { type: "User", id: "u2" })),
        ).toMatchObject({ code: "party.account-needs-person" });
        yield* parties.restore(sam.id);
        yield* parties.unlinkAccount(sam.id, account);
        expect((yield* parties.linkAccount(kim.id, account)).accounts).toEqual([account]);
      }).pipe(as("ana")),
    );

    it.effect("finds parties by name, role, tag, identifier and email", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const company = yield* parties.create({
          ...acme,
          roles: ["supplier"],
          tags: ["vip"],
          identifiers: [taxNumber("123456")],
        });
        const sam = yield* parties.create({
          details: person("Sam", "Lee"),
          contactMechanisms: [{ kind: "email", value: "Sam.Lee@Example.com" }],
        });
        const found = (query: Parameters<typeof parties.find>[0]) =>
          Effect.map(parties.find(query), ({ items }) => items.map(({ id }) => id));
        expect(yield* found({ search: "HOLDINGS" })).toEqual([company.id]);
        expect(yield* found({ role: "supplier", tag: "vip" })).toEqual([company.id]);
        expect(yield* found({ role: "supplier", kind: "Person" })).toEqual([]);
        expect(yield* found({ identifier: { scheme: "AU.TEST", value: "123 456" } })).toEqual([
          company.id,
        ]);
        expect(yield* found({ email: " sam.lee@example.com" })).toEqual([sam.id]);
        expect(yield* found({ sort: [{ field: "displayName", direction: "desc" }] })).toEqual([
          sam.id,
          company.id,
        ]);
        const blank = yield* Effect.flip(found({ identifier: { scheme: "AU.TEST", value: "" } }));
        expect(blank.message).toMatch(/^identifier\.value/);
      }).pipe(as("ana")),
    );

    it.effect(
      "records one event for each change, and none for a command that changes nothing",
      () =>
        Effect.gen(function* () {
          const parties = yield* Parties.Parties;
          const { id } = yield* parties.create(acme);
          yield* parties.addRole(id, "customer");
          yield* parties.addRole(id, "customer");
          yield* parties.removeRole(id, "supplier");
          yield* parties.removeRole(id, "customer");
          const { contactMechanisms } = yield* parties.addContactMechanism(id, {
            kind: "website",
            value: "https://example.com",
          });
          const website = yield* Effect.fromNullishOr(contactMechanisms[0]);
          yield* parties.updateContactMechanism(id, website.id, {
            kind: "phone",
            value: "+61 2 5550 1234",
          });
          yield* parties.removeContactMechanism(id, website.id);
          yield* parties.archive(id);
          yield* parties.restore(id);
          const events = yield* takeEvents();
          expect(events.map(({ type }) => type)).toEqual([
            "party.created",
            "party.role-added",
            "party.role-removed",
            "party.contact-mechanism-added",
            "party.contact-mechanism-updated",
            "party.contact-mechanism-removed",
            "party.archived",
            "party.restored",
          ]);
          const versions = Array.map(events, ({ aggregate }) => aggregate.version);
          expect(versions).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
          expect((yield* parties.get(id)).audit.version).toBe(8);
        }).pipe(as("ana")),
    );

    it.effect("records no personal data, a host's own included", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const extensions = {
          ...(yield* Loyalty.of({ tier: "gold" })),
          ...(yield* Birthday.of("1990-01-01")),
        };
        const party = yield* parties.create({
          details: person("Samantha", "Leeson"),
          identifiers: [taxNumber("987654")],
          contactMechanisms: [{ kind: "email", value: "samantha@example.com" }],
          addresses: [{ type: "billing", address: address("9 Hidden St") }],
          extensions,
        });
        yield* parties.update(party.id, { extensions, displayName: "Samantha L" });
        expect(yield* Birthday.get(party)).toEqual(Option.some("1990-01-01"));
        const events = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(
          yield* takeEvents(),
        );
        expect(events).toContain("acme.loyalty");
        expect(events).not.toMatch(/Samantha|Leeson|987654|example\.com|Hidden|1990/);
      }).pipe(as("ana")),
    );

    it.effect("makes a person a contact of an organisation, creating both or neither", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const made = yield* parties.addContact({
          person: { details: person("Sam", "Lee"), roles: ["contact"] },
          organisation: { ...acme, identifiers: [taxNumber("123456")] },
          title: "Buyer",
        });
        expect(yield* parties.get(made.person.id)).toEqual(made.person);
        expect(made.person.relationships).toMatchObject([
          { kind: "contact-of", partyId: made.organisation.id, title: Option.some("Buyer") },
        ]);
        yield* takeEvents();

        // The organisation's identifier is taken, so the person is not stored either.
        const taken = yield* Effect.flip(
          parties.addContact({
            person: { details: person("Kim", "Ng") },
            organisation: { ...acme, identifiers: [taxNumber("123456")] },
          }),
        );
        expect(taken).toMatchObject({ _tag: "AlreadyExists", key: "AU.TEST" });
        const shared = [taxNumber("777777")];
        const both = yield* Effect.flip(
          parties.addContact({
            person: { details: person("Kim", "Ng"), identifiers: shared },
            organisation: { ...acme, identifiers: shared },
          }),
        );
        expect(both).toMatchObject({ _tag: "AlreadyExists", key: "AU.TEST" });
        expect((yield* parties.find({})).items).toHaveLength(2);
        expect(yield* takeEvents()).toEqual([]);
      }).pipe(as("ana")),
    );

    it.effect("relates stored parties as contacts, keeping what is known of one already", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const { id: organisationId } = yield* parties.create(acme);
        const { person: sam } = yield* parties.addContact({
          person: { details: person("Sam", "Lee") },
          organisation: organisationId,
          title: "Buyer",
        });
        const again = yield* parties.addContact({ person: sam.id, organisation: organisationId });
        expect(again.person).toEqual(sam);
        const promoted = yield* parties.addContact({
          person: sam.id,
          organisation: organisationId,
          title: "Director",
        });
        expect(promoted.person.relationships).toMatchObject([{ title: Option.some("Director") }]);
        const codeOf = (input: Party.ContactInput) =>
          parties.addContact(input).pipe(
            Effect.as("none"),
            Effect.catchTag("BusinessRuleViolation", ({ code }) => Effect.succeed(code)),
          );
        expect(yield* codeOf({ person: acme, organisation: organisationId })).toBe(
          "party.contact-not-person",
        );
        expect(yield* codeOf({ person: sam.id, organisation: sam.id })).toBe(
          "party.contact-not-organisation",
        );
        expect((yield* parties.find({})).items).toHaveLength(2);
      }).pipe(as("ana")),
    );

    it.effect("sets and removes extensions without touching the others", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const { id } = yield* parties.create({
          ...acme,
          extensions: yield* Loyalty.of({ tier: "silver" }),
        });
        const both = yield* parties.update(id, { extensions: yield* Birthday.of("1990-01-01") });
        expect(Record.keys(both.extensions).toSorted()).toEqual(["acme.birthday", "acme.loyalty"]);
        const one = yield* parties.update(id, { removeExtensions: ["acme.birthday"] });
        expect(yield* Loyalty.get(one)).toEqual(Option.some({ tier: "silver" }));
        expect(Record.keys(one.extensions)).toEqual(["acme.loyalty"]);
      }).pipe(as("ana")),
    );

    it.effect("finds parties by a registered extension's fields, and by no other's", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const create = (tier: "silver" | "gold") =>
          Effect.flatMap(Loyalty.of({ tier }), (extensions) =>
            parties.create({ ...acme, roles: ["customer"], extensions }),
          );
        const gold = yield* create("gold");
        yield* create("silver");
        const found = yield* parties.find({
          role: "customer",
          extensions: [yield* Loyalty.where({ tier: "gold" })],
        });
        expect(found.items.map(({ id }) => id)).toEqual([gold.id]);
        const Other = Extension.make({
          entity: Party.ENTITY,
          namespace: "acme.other",
          schema: Schema.Struct({ tier: Schema.String }),
        });
        const refused = yield* Effect.flip(
          parties.find({ extensions: [yield* Other.where({ tier: "gold" })] }),
        );
        expect(refused).toMatchObject({ issues: [{ path: ["extensions", 0] }] });
      }).pipe(as("ana")),
    );

    it.effect("refuses a stale version, an archived party and another tenant's", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const { id } = yield* parties.create(acme);
        yield* parties.addRole(id, "customer", 1);
        const tagOf = (version?: number) =>
          Effect.map(Effect.flip(parties.addRole(id, "supplier", version)), ({ _tag }) => _tag);
        expect(yield* tagOf(1)).toBe("ConcurrencyConflict");
        expect(yield* tagOf().pipe(as("ana", otherTenant))).toBe("NotFound");
        yield* parties.archive(id, 2);
        expect(yield* tagOf()).toBe("InvalidTransition");
        expect((yield* parties.find({})).items).toEqual([]);
        expect(yield* Effect.flip(parties.archive(id))).toMatchObject({
          _tag: "InvalidTransition",
        });
      }).pipe(as("ana")),
    );
  });

const policies = [
  Auth.Policy.permit({
    id: "staff-do-anything",
    principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
    resource: Auth.Policy.isType("Party"),
  }),
  Auth.Policy.permit({
    id: "readers-read",
    principal: Auth.Policy.eq(Auth.Entity.ref("User", "reader")),
    action: Auth.Policy.eq(Auth.Entity.ref("Action", "party:read")),
    resource: Auth.Policy.isType("Party"),
  }),
  Auth.Policy.permit({
    id: "mergers-merge",
    principal: Auth.Policy.eq(Auth.Entity.ref("User", "merger")),
    action: Auth.Policy.eq(Auth.Entity.ref("Action", "party:merge")),
    resource: Auth.Policy.isType("Party"),
  }),
];

const model = Authorization.model({ principals: ["User"], catalogues: [Parties.actions] });

export const partiesPolicySuite = (store: Store): void =>
  suite(store, Layer.orDie(Auth.Authorizer.Authorizer.layer({ policies, model })))(
    "Parties under a policy",
    (it) => {
      it.effect("asks for `party:link-account` too when a merge would move an account", () =>
        Effect.gen(function* () {
          const parties = yield* Parties.Parties;
          const create = parties.create({ details: person("Sam", "Lee") }).pipe(as("ana"));
          const [kept, linked, plain] = [yield* create, yield* create, yield* create];
          yield* parties.linkAccount(linked.id, { type: "User", id: "u1" }).pipe(as("ana"));
          const merge = (id: Party.PartyId) => parties.merge(kept.id, [id]).pipe(as("merger"));
          expect(yield* Effect.flip(merge(linked.id))).toMatchObject({
            action: "party:link-account",
          });
          expect((yield* parties.get(linked.id).pipe(as("ana"))).accounts).toHaveLength(1);
          expect((yield* merge(plain.id)).accounts).toEqual([]);
        }),
      );

      it.effect(
        "asks for its action before every command and read, and changes nothing if denied",
        () =>
          Effect.gen(function* () {
            const parties = yield* Parties.Parties;
            const party = yield* parties
              .create({ ...acme, addresses: [{ type: "billing", address: address("1 First St") }] })
              .pipe(as("ana"));
            const addressId = (yield* Effect.fromNullishOr(party.addresses[0])).id;
            const mechanismId = Party.ContactMechanismId.make(
              "0190a6e4-1c2d-7abc-8def-0123456789ab",
            );
            const input: Party.AddressInput = { type: "postal", address: address("2 Second St") };
            const email: Party.ContactMechanismInput = { kind: "email", value: "a@example.com" };
            const { id } = party;
            const denied = {
              create: Effect.asVoid(parties.create(acme)),
              addContact: Effect.asVoid(parties.addContact({ person: acme, organisation: id })),
              find: Effect.asVoid(parties.find({})),
              update: Effect.asVoid(parties.update(id, { tags: ["x"] })),
              addRole: Effect.asVoid(parties.addRole(id, "customer")),
              removeRole: Effect.asVoid(parties.removeRole(id, "customer")),
              addAddress: Effect.asVoid(parties.addAddress(id, input)),
              updateAddress: Effect.asVoid(parties.updateAddress(id, addressId, input)),
              removeAddress: Effect.asVoid(parties.removeAddress(id, addressId)),
              addContactMechanism: Effect.asVoid(parties.addContactMechanism(id, email)),
              updateContactMechanism: Effect.asVoid(
                parties.updateContactMechanism(id, mechanismId, email),
              ),
              removeContactMechanism: Effect.asVoid(
                parties.removeContactMechanism(id, mechanismId),
              ),
              relate: Effect.asVoid(parties.relate(id, { kind: "parent-of", partyId: id })),
              unrelate: Effect.asVoid(parties.unrelate(id, "parent-of", id)),
              linkAccount: Effect.asVoid(parties.linkAccount(id, { type: "User", id: "u1" })),
              unlinkAccount: Effect.asVoid(parties.unlinkAccount(id, { type: "User", id: "u1" })),
              archive: Effect.asVoid(parties.archive(id)),
              restore: Effect.asVoid(parties.restore(id)),
              findDuplicates: Effect.asVoid(parties.findDuplicates(acme)),
              merge: Effect.asVoid(parties.merge(id, [Party.PartyId.make(mechanismId)])),
            };
            // Every method of the service but the two that ask for `party:read`, so a new one cannot be missed.
            expect(Record.keys(denied).toSorted()).toEqual(
              Record.keys({ ...parties })
                .filter((name) => name !== "get" && name !== "snapshot")
                .toSorted(),
            );
            const errors = yield* Effect.forEach(
              Record.toEntries(denied),
              ([name, call]) => Effect.map(Effect.flip(call), ({ _tag }) => [name, _tag] as const),
              { concurrency: 1 },
            ).pipe(as("reader"));
            expect(errors).toEqual(Record.keys(denied).map((name) => [name, "Forbidden"]));
            expect(yield* parties.get(id).pipe(as("reader"))).toEqual(party);
            const unread = yield* Effect.all(
              [
                Effect.flip(parties.get(id)),
                Effect.flip(parties.snapshot(id, { purpose: "billing" })),
              ],
              { concurrency: 1 },
            ).pipe(as("nobody"));
            expect(unread).toMatchObject([{ action: "party:read" }, { action: "party:read" }]);
            expect((yield* takeEvents().pipe(as("ana"))).map(({ type }) => type)).toEqual([
              "party.created",
            ]);
          }),
      );
    },
  );
