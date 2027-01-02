/** What the segment service does, whatever stores the segments. */
import { eventsOf } from "../../../core/tests/trail.fixtures.ts";
import { expect } from "vite-plus/test";
import * as Address from "@thomasfosterau/effect-biz/Address";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Country from "@thomasfosterau/effect-biz/Country";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import * as Consents from "@thomasfosterau/effect-biz/crm/Consents";
import * as Segment from "@thomasfosterau/effect-biz/crm/Segment";
import * as SegmentEvent from "@thomasfosterau/effect-biz/crm/SegmentEvent";
import * as Segments from "@thomasfosterau/effect-biz/crm/Segments";
import * as SegmentSubscriber from "../../src/crm/SegmentSubscriber.ts";
import {
  as,
  company,
  handleAll,
  Loyalty,
  order,
  organisation,
  otherCompany,
  otherTenant,
  person,
  refusalsOf,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";
import { PartyStores } from "../../src/party/internal/stores.ts";

const events = Effect.map(takeEvents(eventsOf(SegmentEvent)), (found) =>
  Array.map(found, ({ type }) => type.replace("crm.segment.", "")),
);

const AU = Country.CountryCode.make("AU");
const NZ = Country.CountryCode.make("NZ");

const names = ({ items }: Page.Page<Party.Party>) =>
  Array.map(items, ({ displayName }) => displayName);

const addressIn = (country: Country.CountryCode, subdivision?: string) => ({
  type: "postal" as const,
  address: new Address.Address({
    lines: ["1 Example Street"],
    locality: Option.none(),
    subdivision: Option.fromUndefinedOr(subdivision),
    postcode: Option.none(),
    country,
  }),
});

/** Makes a party a customer of the company in a group. */
const newCustomer = Effect.fnUntraced(function* (partyId: Party.PartyId, group: string) {
  const { customers } = yield* PartyStores.provide(PartyStores.from("profiles"));
  yield* customers.insert(
    new Profile.CustomerProfile({
      id: Profile.profileIdOf(company, partyId),
      companyId: company,
      partyId,
      currency: Option.none(),
      creditLimit: Option.none(),
      onCreditHold: false,
      billingAddressId: Option.none(),
      shippingAddressId: Option.none(),
      salesRepId: Option.none(),
      group: Option.some(group),
      shouldShipComplete: Option.none(),
      invoicing: Option.none(),
      paymentTerms: Option.none(),
      taxTreatment: Option.none(),
      shippingMethod: Option.none(),
      accountCategory: Option.none(),
      audit: yield* Audit.created,
    }),
  );
});

const newParty = Effect.fnUntraced(function* (
  name: string,
  input: Omit<Party.CreateInput, "details"> = {},
) {
  const parties = yield* Parties.Parties;

  return (yield* parties.create({ details: organisation(name), ...input })).id;
});

/** The names on every page of a segment from this request on. */
const pagesOf = (
  id: Segment.SegmentId,
  request: Page.Request,
): Effect.Effect<
  ReadonlyArray<ReadonlyArray<string>>,
  Effect.Error<ReturnType<Segments.Service["evaluate"]>>,
  Segments.Segments | Parties.CallContext
> =>
  Effect.gen(function* () {
    const segments = yield* Segments.Segments;
    const page = yield* segments.evaluate(id, {}, request);
    const rest = yield* Effect.forEach(
      Option.toArray(page.nextCursor),
      (cursor) => pagesOf(id, { ...request, cursor }),
      { concurrency: 1 },
    );

    return [names(page), ...Array.flatten(rest)];
  });

export const segmentsSuite = <E>(storage: Storage<E>): void =>
  suite("segments", storage, (test) => {
    test("finds the parties that meet every criterion, by any of its values", () =>
      Effect.gen(function* () {
        const segments = yield* Segments.Segments;
        const parties = yield* Parties.Parties;
        const gold = yield* Loyalty.of({ tier: "gold" });
        const acme = yield* newParty("Acme", {
          roles: ["customer"],
          tags: ["vip"],
          addresses: [addressIn(AU, "NSW")],
          extensions: gold,
        });
        const kiwi = yield* newParty("Kiwi", {
          roles: ["supplier"],
          tags: ["vip", "local"],
          addresses: [addressIn(NZ)],
        });
        yield* parties.create({ details: person("Sam"), roles: ["customer"] });
        yield* newCustomer(acme, "wholesale");
        yield* newCustomer(kiwi, "retail");
        const goldOnly = yield* Effect.flatMap(Loyalty.where({ tier: "gold" }), Segment.where);

        const cases: ReadonlyArray<readonly [Segment.Criteria, ReadonlyArray<string>]> = [
          [{}, ["Acme", "Kiwi", "Sam"]],
          [{ kind: "Person" }, ["Sam"]],
          [{ roles: ["customer"] }, ["Acme", "Sam"]],
          [{ roles: ["customer", "supplier"], kind: "Organisation" }, ["Acme", "Kiwi"]],
          [{ tags: ["vip"], roles: ["customer"] }, ["Acme"]],
          [{ tags: ["local", "other"] }, ["Kiwi"]],
          [{ locations: [{ country: AU }, { country: NZ }] }, ["Acme", "Kiwi"]],
          [{ locations: [{ country: AU, subdivision: "VIC" }] }, []],
          [{ locations: [{ country: AU, subdivision: "NSW" }] }, ["Acme"]],
          [{ customerGroups: { companyId: company, groups: ["wholesale", "trade"] } }, ["Acme"]],
          [{ customerGroups: { companyId: otherCompany, groups: ["wholesale"] } }, []],
          [{ extensions: [goldOnly] }, ["Acme"]],
        ];
        yield* Effect.forEach(
          cases,
          ([criteria, expected]) =>
            Effect.map(segments.preview(criteria), (page) => {
              expect({ criteria, found: names(page) }).toEqual({ criteria, found: expected });
            }),
          { concurrency: 1 },
        );
      }).pipe(as("ana")));

    test("leaves out who has not consented, as the segment or the caller requires", () =>
      Effect.gen(function* () {
        const segments = yield* Segments.Segments;
        const consents = yield* Consents.Consents;
        const [both, emailOnly, withdrawn] = [
          yield* newParty("Both"),
          yield* newParty("Email only"),
          yield* newParty("Withdrawn"),
        ];
        yield* newParty("Never asked");
        const grant = { basis: "express", source: "checkout" } as const;
        yield* Effect.forEach(
          [both, emailOnly, withdrawn],
          (id) => consents.grant(id, { ...grant, channel: "email" }),
          { concurrency: 1 },
        );
        yield* consents.grant(both, { ...grant, channel: "sms" });
        yield* consents.unsubscribe(withdrawn, { source: "unsubscribe-link" });

        const open = yield* segments.create({ name: "Everyone", criteria: {} });
        const strict = yield* segments.create({
          name: "Newsletter",
          criteria: {},
          requiresConsent: "email",
        });
        const listed = yield* segments.create({ name: "Listed", requiresConsent: "email" });
        yield* segments.addMembers(listed.id, [withdrawn, both]);

        expect(names(yield* segments.evaluate(open.id))).toHaveLength(4);
        expect(names(yield* segments.evaluate(open.id, { consent: "email" }))).toEqual([
          "Both",
          "Email only",
        ]);
        expect(names(yield* segments.evaluate(strict.id))).toEqual(["Both", "Email only"]);
        expect(names(yield* segments.evaluate(strict.id, { consent: "sms" }))).toEqual(["Both"]);
        expect(names(yield* segments.evaluate(listed.id))).toEqual(["Both"]);
        expect(names(yield* segments.preview({}, { consent: "sms" }))).toEqual(["Both"]);
      }).pipe(as("ana")));

    test("pages through a segment once each, whatever it leaves out", () =>
      Effect.gen(function* () {
        const segments = yield* Segments.Segments;
        const ids = yield* Effect.forEach(
          Array.range(1, 7),
          (count) =>
            newParty(`Party ${count}`, { tags: count % 2 === 0 ? ["even"] : ["odd", "prime"] }),
          { concurrency: 1 },
        );
        const saved = yield* segments.create({ name: "Odd", criteria: { tags: ["odd", "x"] } });
        expect(yield* pagesOf(saved.id, { limit: 2 })).toEqual([
          ["Party 1", "Party 3"],
          ["Party 5", "Party 7"],
        ]);
        const listed = yield* segments.create({ name: "Listed" });
        yield* Effect.forEach(ids, (id) => segments.addMembers(listed.id, [id]), {
          concurrency: 1,
        });
        expect(yield* pagesOf(listed.id, { limit: 3 })).toEqual([
          ["Party 1", "Party 2", "Party 3"],
          ["Party 4", "Party 5", "Party 6"],
          ["Party 7"],
        ]);
        const { nextCursor } = yield* segments.find({}, { limit: 1 });
        const refused = yield* Effect.flip(
          segments.evaluate(saved.id, {}, { cursor: yield* Effect.fromOption(nextCursor) }),
        );
        expect(refused._tag).toBe("ValidationError");
      }).pipe(as("ana")));

    test("finds who last ordered long enough ago, or lately enough, a page at a time", () =>
      Effect.gen(function* () {
        const segments = yield* Segments.Segments;
        // Party 1 orders first and Party 6 last, a day apart; Party 1 orders again at the end.
        const ids = yield* Effect.forEach(
          Array.range(1, 6),
          (count) => newParty(`Party ${count}`, { roles: ["customer"] }),
          { concurrency: 1 },
        );
        yield* newParty("Never ordered", { roles: ["customer"] });
        yield* Effect.forEach(ids, (id) => Effect.andThen(order(id), TestClock.adjust("1 day")), {
          concurrency: 1,
        });
        yield* order(yield* Effect.fromOption(Array.head(ids)));

        const lapsed = yield* segments.create({
          name: "Lapsed",
          criteria: { roles: ["customer"], lastOrdered: { atLeastDaysAgo: 3 } },
        });
        expect(yield* pagesOf(lapsed.id, { limit: 2 })).toEqual([
          ["Party 2", "Party 3"],
          ["Party 4"],
        ]);
        const found = (lastOrdered: Segment.LastOrdered) =>
          Effect.map(segments.preview({ lastOrdered }), names);
        expect(yield* found({ atMostDaysAgo: 2 })).toEqual(["Party 1", "Party 5", "Party 6"]);
        expect(yield* found({ atLeastDaysAgo: 2, atMostDaysAgo: 3 })).toEqual([
          "Party 4",
          "Party 5",
        ]);
        // It is counted back from now, not from when it was saved.
        yield* TestClock.adjust("1 day");
        expect(names(yield* segments.evaluate(lapsed.id))).toEqual([
          "Party 2",
          "Party 3",
          "Party 4",
          "Party 5",
        ]);
        expect(
          yield* refusalsOf([
            segments.preview({ lastOrdered: {} }),
            segments.preview({ lastOrdered: { atLeastDaysAgo: 3, atMostDaysAgo: 2 } }),
          ]),
        ).toEqual(["ValidationError", "ValidationError"]);
      }).pipe(as("ana")));

    test("stops a page after so many reads, and goes on from there", () =>
      Effect.gen(function* () {
        const segments = yield* Segments.Segments;
        yield* Effect.forEach(Array.range(1, 2001), (count) => newParty(`Party ${count}`), {
          concurrency: 1,
          discard: true,
        });
        yield* newParty("Rare", { tags: ["rare"] });
        const first = yield* segments.preview({ tags: ["rare", "rarer"] });
        expect(names(first)).toEqual([]);
        const second = yield* segments.preview(
          { tags: ["rare", "rarer"] },
          {},
          { cursor: yield* Effect.fromOption(first.nextCursor) },
        );
        expect(names(second)).toEqual(["Rare"]);
        expect(Option.isNone(second.nextCursor)).toBe(true);
      }).pipe(as("ana")));

    test("keeps a static segment's members, and leaves out those archived", () =>
      Effect.gen(function* () {
        const segments = yield* Segments.Segments;
        const parties = yield* Parties.Parties;
        const acme = yield* newParty("Acme");
        const beta = yield* newParty("Beta");
        const { id } = yield* segments.create({ name: "Friends" });
        yield* segments.addMembers(id, [beta, acme, beta]);
        yield* segments.addMembers(id, [acme]);
        expect(names(yield* segments.evaluate(id))).toEqual(["Acme", "Beta"]);
        yield* parties.archive(acme);
        expect(names(yield* segments.evaluate(id))).toEqual(["Beta"]);
        yield* segments.removeMembers(id, [beta]);
        expect(names(yield* segments.evaluate(id))).toEqual([]);
        expect(yield* events).toEqual(["created", "members-changed", "members-changed"]);
      }).pipe(as("ana")));

    test("puts the survivor in place of merged members", () =>
      Effect.gen(function* () {
        const segments = yield* Segments.Segments;
        const parties = yield* Parties.Parties;
        const survivor = yield* newParty("Acme");
        const merged = yield* newParty("Acme again");
        const { id } = yield* segments.create({ name: "Friends" });
        yield* segments.create({ name: "Everyone", criteria: {} });
        yield* segments.addMembers(id, [merged]);
        yield* parties.merge(survivor, [merged]);
        expect(names(yield* segments.evaluate(id))).toEqual([]);
        yield* handleAll(yield* SegmentSubscriber.repointMerged);
        expect(names(yield* segments.evaluate(id))).toEqual(["Acme"]);

        const later = yield* segments.create({ name: "Later" });
        yield* segments.addMembers(later.id, [merged]);
        expect(names(yield* segments.evaluate(later.id))).toEqual(["Acme"]);
      }).pipe(as("ana")));

    test("changes only what its kind has", () =>
      Effect.gen(function* () {
        const segments = yield* Segments.Segments;
        const acme = yield* newParty("Acme", { roles: ["customer"] });
        const saved = yield* segments.create({
          name: "Suppliers",
          description: "Who we buy from",
          criteria: { roles: ["supplier"] },
          requiresConsent: "email",
        });
        const listed = yield* segments.create({ name: "Listed" });
        const updated = yield* segments.update(saved.id, {
          name: "Customers",
          description: Option.none(),
          criteria: { roles: ["customer"] },
          requiresConsent: Option.none(),
        });
        expect(updated).toMatchObject({ name: "Customers", description: Option.none() });
        expect(names(yield* segments.evaluate(saved.id))).toEqual(["Acme"]);
        expect((yield* segments.update(saved.id, { name: "Customers" })).audit.version).toBe(2);

        const refusals = yield* Effect.forEach(
          [segments.update(listed.id, { criteria: {} }), segments.addMembers(saved.id, [acme])],
          (call) => Effect.flip(call),
          { concurrency: 1 },
        );
        expect(refusals).toMatchObject([
          { code: "crm.segment-static" },
          { code: "crm.segment-dynamic" },
        ]);
      }).pipe(as("ana")));

    test("archives and restores, and changes nothing meanwhile", () =>
      Effect.gen(function* () {
        const segments = yield* Segments.Segments;
        const { id } = yield* segments.create({ name: "Friends" });
        yield* segments.archive(id);
        expect((yield* segments.find({})).items).toEqual([]);
        const refused = yield* Effect.flip(segments.update(id, { name: "Foes" }));
        expect(refused._tag).toBe("InvalidTransition");
        yield* segments.restore(id);
        expect((yield* segments.get(id)).name).toBe("Friends");
        expect(yield* events).toEqual(["created", "archived", "restored"]);
      }).pipe(as("ana")));

    test("refuses who may not, and an evaluation by who may not list parties", () =>
      Effect.gen(function* () {
        const segments = yield* Segments.Segments;
        const { id } = yield* segments.create({ name: "All", criteria: {} }).pipe(as("lee"));
        const refusals = yield* refusalsOf([
          segments.evaluate(id).pipe(as("lee")),
          segments.preview({}).pipe(as("lee")),
          segments.create({ name: "All" }).pipe(as("eve")),
          segments.get(id).pipe(as("eve")),
          segments.find({}).pipe(as("eve")),
          segments.update(id, { name: "Mine" }).pipe(as("eve")),
          segments.archive(id).pipe(as("eve")),
          segments.evaluate(id).pipe(as("ana", otherTenant)),
          segments.create({ name: " " }).pipe(as("ana")),
        ]);
        expect(refusals).toEqual([
          ...Array.replicate("Forbidden", 7),
          "NotFound",
          "ValidationError",
        ]);
      }));
  });
