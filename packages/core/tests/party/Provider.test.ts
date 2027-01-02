import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as BizError from "../../src/BizError.ts";
import * as Identifier from "../../src/Identifier.ts";
import * as Localisation from "../../src/Localisation.ts";
import * as Page from "../../src/Page.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Parties from "../../src/party/Parties.ts";
import * as Party from "../../src/party/Party.ts";
import * as Profile from "../../src/party/Profile.ts";
import * as Profiles from "../../src/party/Profiles.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { callEverything, implementationOf, sampleOf, StandIn } from "../provider.fixtures.ts";
import { clients, HostApi, hostOver, rpcs, signIn, user } from "./Api.fixtures.ts";
import { address, as, locale, organisation } from "./fixtures.ts";

const { eq } = Auth.Policy;

const partyId = (last: number) => Party.PartyId.make(`0190a6e4-1c2d-7abc-8def-0000000000d${last}`);

/** Ana does everything; Lee does nothing; Kim reads one party. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({ id: "ana-manages", principal: eq(user("ana")) }),
      Auth.Policy.permit({
        id: "kim-reads-one",
        principal: eq(user("kim")),
        resource: eq(Auth.Entity.ref(Party.ENTITY, partyId(1))),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [Parties.actions, Profiles.customerActions, Profiles.supplierActions],
    }),
  }),
);

const services = Layer.mergeAll(
  Layer.effect(
    Parties.Parties,
    Effect.flatMap(implementationOf<Parties.Implementation>("Parties"), Parties.make),
  ),
  Layer.effect(
    Profiles.Profiles,
    Effect.flatMap(implementationOf<Profiles.Implementation>("Profiles"), Profiles.make),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const unchecked = services.pipe(Layer.provide(Localisation.layer([])));
const checked = services.pipe(Layer.provide(Localisation.layer([locale])));

const inCompany = Tenancy.withCompany(
  Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1"),
);

/** The method the provider was asked for, or the kind of error that came first. */
const summaryOf = (outcome: string) =>
  outcome
    .replace(/^: (\w+):[^]*$/, "refused: $1")
    // The stand-in answers with what the wire shows, which some answers are not read from.
    .replace(/^(\w+\.\w+): [^]*$/, "$1");

const everything = Effect.fnUntraced(function* (caller: string) {
  yield* signIn(user(caller)).pipe(inCompany);
  const outcomes = yield* callEverything({ api: HostApi, rpcs, clients: yield* clients });

  return { http: Record.map(outcomes.http, summaryOf), rpc: Record.map(outcomes.rpc, summaryOf) };
});

layer(hostOver(unchecked), { buildPerTest: true })("parties over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      const { http, rpc } = yield* everything("ana");
      expect({ ...http, ...rpc }).toMatchInlineSnapshot(`
        {
          "parties.customer-profile.get": "Profiles.getCustomerProfile",
          "parties.customer-profile.list": "Profiles.findCustomerProfiles",
          "parties.customer-profile.place-on-credit-hold": "Profiles.placeOnCreditHold",
          "parties.customer-profile.release-credit-hold": "Profiles.releaseCreditHold",
          "parties.customer-profile.set": "Profiles.setCustomerProfile",
          "parties.party.add-address": "Parties.addAddress",
          "parties.party.add-contact": "Parties.addContact",
          "parties.party.add-contact-mechanism": "Parties.addContactMechanism",
          "parties.party.add-role": "Parties.addRole",
          "parties.party.archive": "Parties.archive",
          "parties.party.create": "Parties.create",
          "parties.party.find-duplicates": "Parties.findDuplicates",
          "parties.party.get": "Parties.get",
          "parties.party.link-account": "Parties.linkAccount",
          "parties.party.list": "Parties.find",
          "parties.party.merge": "Parties.merge",
          "parties.party.relate": "Parties.relate",
          "parties.party.remove-address": "Parties.removeAddress",
          "parties.party.remove-contact-mechanism": "Parties.removeContactMechanism",
          "parties.party.remove-role": "Parties.removeRole",
          "parties.party.restore": "Parties.restore",
          "parties.party.snapshot": "Parties.snapshot",
          "parties.party.unlink-account": "Parties.unlinkAccount",
          "parties.party.unrelate": "Parties.unrelate",
          "parties.party.update": "Parties.update",
          "parties.party.update-address": "Parties.updateAddress",
          "parties.party.update-contact-mechanism": "Parties.updateContactMechanism",
          "parties.supplier-profile.get": "Profiles.getSupplierProfile",
          "parties.supplier-profile.list": "Profiles.findSupplierProfiles",
          "parties.supplier-profile.set": "Profiles.setSupplierProfile",
        }
      `);
      // A sampled profile's id has the pattern of one, but is not two ids; nor is a sampled email one.
      const differing = Record.filter(rpc, (method, name) => name in http && http[name] !== method);
      expect(Record.keys(differing).toSorted()).toEqual([
        "parties.customer-profile.get",
        "parties.customer-profile.place-on-credit-hold",
        "parties.customer-profile.release-credit-hold",
        "parties.customer-profile.set",
        "parties.party.add-contact-mechanism",
        "parties.party.update-contact-mechanism",
        "parties.supplier-profile.get",
        "parties.supplier-profile.set",
      ]);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing that the policies refuse", () =>
    Effect.gen(function* () {
      const { http, rpc } = yield* everything("lee");
      expect(Record.filter({ ...rpc, ...http }, (outcome) => outcome !== "refused: Forbidden"))
        .toMatchInlineSnapshot(`
        {
          "parties.customer-profile.get": "refused: ValidationError",
          "parties.customer-profile.place-on-credit-hold": "refused: ValidationError",
          "parties.customer-profile.release-credit-hold": "refused: ValidationError",
          "parties.customer-profile.set": "refused: ValidationError",
          "parties.party.add-contact-mechanism": "refused: ValidationError",
          "parties.party.update-contact-mechanism": "refused: ValidationError",
          "parties.supplier-profile.get": "refused: ValidationError",
          "parties.supplier-profile.set": "refused: ValidationError",
        }
      `);
    }).pipe(as("ana")),
  );
});

/** A stored party with a known id. */
const storedParty = (last: number) =>
  Effect.map(
    sampleOf(Party.Party),
    (sample) =>
      new Party.Party({ ...fieldsOf(sample), id: partyId(last), mergedInto: Option.none() }),
  );

layer(hostOver(unchecked), { buildPerTest: true })("a list over HTTP", (it) => {
  it.effect("asks for all that its URL says, and shows what was found", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http } = yield* clients;
      const { given, answer } = yield* StandIn;
      const found = yield* storedParty(1);
      const cursor = Option.some(Page.Cursor.make("next"));
      yield* Ref.set(answer, { items: [found], nextCursor: cursor });
      const holding = { role: "customer", tag: "vip", relatedTo: partyId(2) } as const;
      const listed = yield* http.parties["party.list"]({
        query: { ...holding, accountType: "User", accountId: "u1", archivedState: "only" },
      });
      expect(Array.map(listed.data, ({ id }) => id)).toEqual([found.id]);
      expect(yield* Ref.get(given)).toMatchObject([
        { ...holding, account: { type: "User", id: "u1" }, archived: "only" },
        {},
      ]);

      const searched = yield* http.parties["party.search"]({
        payload: { meta: { query: {}, page: {}, holding: { email: "a@example.com" } } },
      });
      expect(searched.meta?.nextCursor).toEqual(cursor);
      expect(yield* Ref.get(given)).toMatchObject([{ email: "a@example.com" }, {}]);

      yield* Ref.set(answer, [{ party: found, score: 0.7, reasons: ["name"] }]);
      const alike = yield* http.parties["party.find-duplicates"]({
        payload: { meta: { details: organisation("Acme") } },
      });
      expect(alike.meta?.candidates).toEqual([
        { partyId: found.id, score: 0.7, reasons: ["name"] },
      ]);
    }).pipe(inCompany),
  );

  it.effect("shows the profiles that a company has", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http } = yield* clients;
      const { answer } = yield* StandIn;
      const customer = yield* sampleOf(Profile.CustomerProfile);
      yield* Ref.set(answer, { items: [customer], nextCursor: Option.none() });
      const customers = yield* http.parties["customer-profile.list"]({ query: {} });
      expect(Array.map(customers.data, ({ id }) => id)).toEqual([customer.id]);
      const supplier = yield* sampleOf(Profile.SupplierProfile);
      yield* Ref.set(answer, { items: [supplier], nextCursor: Option.none() });
      const suppliers = yield* http.parties["supplier-profile.list"]({ query: {} });
      expect(Array.map(suppliers.data, ({ id }) => id)).toEqual([supplier.id]);
    }).pipe(inCompany),
  );
});

layer(checked, { buildPerTest: true })("what core checks before any provider", (it) => {
  it.effect("holds identifiers and addresses to the host's locales, wherever they are given", () =>
    Effect.gen(function* () {
      const parties = yield* Parties.Parties;
      const { asked } = yield* StandIn;
      const wrongNumber = [new Identifier.Identifier({ scheme: "AU.TEST", value: "12" })];
      const wrongAddress = { type: "postal", address: address("1 First St", "20") } as const;
      const input = { details: organisation("Acme") };
      const paths = yield* Effect.forEach(
        [
          parties.create({ ...input, identifiers: wrongNumber }),
          parties.create({ ...input, addresses: [wrongAddress] }),
          parties.update(partyId(1), { identifiers: wrongNumber }),
          parties.addAddress(partyId(1), wrongAddress),
        ],
        (call) =>
          Effect.map(Effect.flip(Effect.asVoid(call)), (error) =>
            Schema.is(BizError.ValidationError)(error)
              ? Array.map(error.issues, ({ path }) => path.join("."))
              : [error._tag],
          ),
        { concurrency: 1 },
      );
      expect(paths).toEqual([
        ["identifiers.0.value"],
        ["addresses.0.address.postcode"],
        ["identifiers.0.value"],
        ["address.postcode"],
      ]);
      expect(yield* Ref.get(asked)).toEqual([]);
    }).pipe(as("ana")),
  );

  it.effect("gives the party another was merged into only to who may read both", () =>
    Effect.gen(function* () {
      const parties = yield* Parties.Parties;
      const { answer } = yield* StandIn;
      const survivor = yield* storedParty(2);
      yield* Ref.set(answer, survivor);
      expect(yield* parties.get(partyId(1)).pipe(as("ana"))).toBe(survivor);
      expect(yield* Effect.flip(parties.get(partyId(1)).pipe(as("kim")))).toMatchObject({
        _tag: "Forbidden",
        resource: `Party::"${partyId(2)}"`,
      });
    }),
  );

  it.effect("looks for identifiers as they are stored, and for duplicates without wrong ones", () =>
    Effect.gen(function* () {
      const parties = yield* Parties.Parties;
      const { given } = yield* StandIn;
      const taxNumber = (value: string) => new Identifier.Identifier({ scheme: "AU.TEST", value });
      yield* parties.find({ identifier: taxNumber("123 456") }, {});
      expect(yield* Ref.get(given)).toEqual([{ identifier: taxNumber("123456") }, {}]);
      expect(yield* Effect.flip(parties.find({ identifier: taxNumber("12") }, {}))).toMatchObject({
        issues: [{ path: ["identifier", "value"] }],
      });
      const draft = { details: organisation("Acme") };
      yield* parties.findDuplicates({
        ...draft,
        identifiers: [taxNumber("123 456"), taxNumber("12")],
      });
      expect(yield* Ref.get(given)).toEqual([{ ...draft, identifiers: [taxNumber("123456")] }]);
    }).pipe(as("ana")),
  );

  it.effect("merges only other parties, and chooses only among them", () =>
    Effect.gen(function* () {
      const parties = yield* Parties.Parties;
      const { asked, given } = yield* StandIn;
      const refused = yield* Effect.flip(
        parties.merge(partyId(1), [partyId(1), partyId(2)], { details: partyId(3) }),
      );
      expect(refused).toMatchObject({
        issues: [{ path: ["mergedIds"] }, { path: ["choices", "details"] }],
      });
      expect(yield* Ref.get(asked)).toEqual([]);
      const choices = { displayName: partyId(2), extensions: partyId(1) };
      yield* parties.merge(partyId(1), [partyId(2), partyId(2)], choices, 3);
      expect(yield* Ref.get(given)).toEqual([partyId(1), [partyId(2)], choices, 3]);
    }).pipe(as("ana")),
  );

  it.effect("says which side of a contact is wrong", () =>
    Effect.gen(function* () {
      const parties = yield* Parties.Parties;
      const wrongAddress = { type: "postal", address: address("1 First St", "20") } as const;
      const organisationInput = { details: organisation("Acme"), addresses: [wrongAddress] };
      expect(
        yield* Effect.flip(
          parties.addContact({ person: partyId(1), organisation: organisationInput }),
        ),
      ).toMatchObject({
        issues: [{ path: ["organisation", "addresses", 0, "address", "postcode"] }],
      });
    }).pipe(as("ana")),
  );
});
