import { expect } from "vite-plus/test";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import {
  Loyalty,
  address,
  as,
  newCompany,
  organisation,
  person,
  takeEvents,
} from "../../../core/tests/party/fixtures.ts";
import { type Store, suite } from "./stores.ts";

const taxNumber = (value: string) => new Identifier.Identifier({ scheme: "AU.TEST", value });

export const mergeSuite = (store: Store): void =>
  suite(store)("Parties.merge", (it) => {
    it.effect("gives the survivor all the others held, once each, and leaves them empty", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const kept = yield* parties.create({
          details: organisation("Acme Pty Ltd"),
          roles: ["customer"],
          addresses: [{ type: "billing", address: address("1 First St") }],
          contactMechanisms: [{ kind: "email", value: "accounts@example.com" }],
          extensions: yield* Loyalty.of({ tier: "silver" }),
        });
        const twin = yield* parties.create({
          details: organisation("ACME", "Acme Trading"),
          roles: ["supplier", "customer"],
          identifiers: [taxNumber("123456")],
          addresses: [
            { type: "billing", address: address("1 First St") },
            { type: "billing", address: address("2 Second St"), makeDefault: true },
          ],
          contactMechanisms: [
            { kind: "email", value: "Accounts@example.com" },
            { kind: "phone", value: "02 5550 1234" },
          ],
          tags: ["vip"],
          extensions: yield* Loyalty.of({ tier: "gold" }),
        });
        yield* parties.relate(twin.id, { kind: "subsidiary-of", partyId: kept.id });
        const merged = yield* parties.merge(kept.id, [twin.id], { displayName: twin.id });
        expect(merged).toMatchObject({
          id: kept.id,
          displayName: "Acme Trading",
          details: { legalName: "Acme Pty Ltd" },
          roles: ["customer", "supplier"],
          identifiers: [{ value: "123456" }],
          relationships: [],
          tags: ["vip"],
          audit: { version: 2 },
        });
        expect(merged.addresses.map(({ id, isDefault }) => [id, isDefault])).toEqual([
          [kept.addresses[0]?.id, true],
          [twin.addresses[1]?.id, false],
        ]);
        expect(merged.contactMechanisms.map(({ value }) => value)).toEqual([
          "accounts@example.com",
          "02 5550 1234",
        ]);
        expect(yield* Loyalty.get(merged)).toEqual(Option.some({ tier: "silver" }));

        expect(yield* parties.get(twin.id)).toEqual(merged);
        expect((yield* parties.find({ archived: "include" })).items).toEqual([merged]);
        const [tombstone] = (yield* parties.find({ mergedInto: kept.id })).items;
        expect(tombstone).toMatchObject({ id: twin.id, identifiers: [], contactMechanisms: [] });

        const events = (yield* takeEvents()).filter(({ type }) => type === "party.merged");
        expect(events).toMatchObject([
          {
            aggregate: { id: kept.id, version: 2 },
            payload: { partyId: kept.id, mergedIds: [twin.id] },
          },
        ]);
      }).pipe(as("ana")),
    );

    it.effect("moves other parties' relationships, and follows a chain of merges", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const create = (name: string) => parties.create({ details: organisation(name) });
        const [firstParty, secondParty, thirdParty] = [
          yield* create("A"),
          yield* create("B"),
          yield* create("C"),
        ];
        const sam = yield* parties.create({ details: person("Sam", "Lee") });
        yield* parties.relate(sam.id, {
          kind: "contact-of",
          partyId: firstParty.id,
          role: "manager",
        });
        yield* parties.relate(sam.id, { kind: "contact-of", partyId: secondParty.id });
        yield* parties.merge(secondParty.id, [firstParty.id]);
        yield* parties.merge(thirdParty.id, [secondParty.id]);
        expect((yield* parties.get(firstParty.id)).id).toBe(thirdParty.id);
        const [holder] = (yield* parties.find({ relatedTo: thirdParty.id })).items;
        expect(holder?.relationships).toMatchObject([
          { kind: "contact-of", partyId: thirdParty.id },
        ]);
        expect((yield* parties.find({ relatedTo: firstParty.id })).items).toEqual([]);
      }).pipe(as("ana")),
    );

    it.effect("moves a merged person's accounts, which then act as the survivor", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const kept = yield* parties.create({ details: person("Sam", "Lee") });
        const twin = yield* parties.create({ details: person("Samuel", "Lee") });
        const [own, moved] = [
          { type: "User", id: "u1" },
          { type: "User", id: "u2" },
        ];
        yield* parties.linkAccount(kept.id, own);
        yield* parties.linkAccount(twin.id, moved);
        expect((yield* parties.merge(kept.id, [twin.id])).accounts).toEqual([own, moved]);
        expect((yield* parties.find({ account: moved })).items.map(({ id }) => id)).toEqual([
          kept.id,
        ]);
        // The merged party no longer holds it, so the survivor can give it up and take it back.
        yield* parties.unlinkAccount(kept.id, moved);
        expect((yield* parties.linkAccount(kept.id, moved)).accounts).toEqual([own, moved]);
        const refused = yield* Effect.flip(
          parties.linkAccount(twin.id, { type: "User", id: "u3" }),
        );
        expect(refused).toMatchObject({ _tag: "InvalidTransition", from: "merged" });
      }).pipe(as("ana")),
    );

    it.effect("refuses every later command on a merged party", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const profiles = yield* Profiles.Profiles;
        const company = yield* newCompany("Ours Pty Ltd");
        const kept = yield* parties.create({ details: organisation("Acme") });
        const twin = yield* parties.create({ details: organisation("Acme") });
        const third = yield* parties.create({ details: organisation("Third") });
        yield* parties.merge(kept.id, [twin.id]);
        const refused = yield* Effect.all(
          [
            Effect.flip(parties.addRole(twin.id, "customer")),
            Effect.flip(parties.removeRole(twin.id, "customer")),
            Effect.flip(parties.archive(twin.id)),
            Effect.flip(parties.merge(third.id, [twin.id])),
            Effect.flip(parties.merge(twin.id, [third.id])),
            Effect.flip(profiles.setCustomerProfile(company.id, twin.id, {})),
          ],
          { concurrency: 1 },
        );
        expect(refused).toMatchObject(
          refused.map(() => ({ _tag: "InvalidTransition", id: twin.id, from: "merged" })),
        );
        expect((yield* parties.find({ mergedInto: kept.id })).items).toMatchObject([
          { roles: [], audit: { version: 2, archivedAt: Option.none() } },
        ]);
        expect((yield* parties.get(third.id)).audit.version).toBe(1);
      }).pipe(as("ana")),
    );

    it.effect("refuses a merge that makes no sense, changing nothing", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const kept = yield* parties.create({ details: organisation("Acme") });
        const twin = yield* parties.create({ details: organisation("Acme") });
        const sam = yield* parties.create({ details: person("Sam", "Lee") });
        const refused = (...args: Parameters<typeof parties.merge>) =>
          Effect.flip(parties.merge(...args));
        expect(yield* refused(kept.id, [kept.id])).toEqual(
          BizError.invalid(["mergedIds"], "Must not name the survivor"),
        );
        expect(yield* refused(kept.id, [twin.id], { details: sam.id })).toEqual(
          BizError.invalid(["choices", "details"], "Not a party in the merge"),
        );
        expect(yield* refused(kept.id, [])).toMatchObject({ _tag: "ValidationError" });
        expect(yield* refused(kept.id, [twin.id, sam.id])).toMatchObject({
          code: "party.merge-kinds-differ",
        });
        expect(yield* refused(kept.id, [twin.id], {}, 7)).toMatchObject({
          _tag: "ConcurrencyConflict",
        });
        yield* parties.archive(twin.id);
        expect(yield* refused(kept.id, [twin.id])).toMatchObject({ from: "archived" });
        expect((yield* parties.get(kept.id)).audit.version).toBe(1);
        expect((yield* parties.get(twin.id)).id).toBe(twin.id);
      }).pipe(as("ana")),
    );

    it.effect("moves profiles, keeps the survivor's own terms, and keeps a hold", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const profiles = yield* Profiles.Profiles;
        const [one, two] = [yield* newCompany("One"), yield* newCompany("Two")];
        const addresses = [{ type: "billing" as const, address: address("1 First St") }];
        const kept = yield* parties.create({ details: organisation("Acme"), addresses });
        const twin = yield* parties.create({ details: organisation("Acme"), addresses });
        const twinAddress = yield* Effect.fromNullishOr(twin.addresses[0]);
        yield* profiles.setCustomerProfile(one.id, kept.id, { group: "ours" });
        yield* profiles.setCustomerProfile(one.id, twin.id, { group: "theirs" });
        yield* profiles.placeOnCreditHold(one.id, twin.id);
        yield* profiles.setCustomerProfile(two.id, twin.id, { billingAddressId: twinAddress.id });
        yield* profiles.setSupplierProfile(two.id, twin.id, { leadTimeDays: 3 });
        yield* parties.merge(kept.id, [twin.id]);
        expect(yield* profiles.getCustomerProfile(one.id, kept.id)).toMatchObject({
          group: Option.some("ours"),
          onCreditHold: true,
        });
        // Its billing address was the survivor's too, so it now names the survivor's.
        expect(yield* profiles.getCustomerProfile(two.id, kept.id)).toMatchObject({
          billingAddressId: Option.map(Option.fromUndefinedOr(kept.addresses[0]), ({ id }) => id),
          onCreditHold: false,
        });
        expect(yield* profiles.getSupplierProfile(two.id, kept.id)).toMatchObject({
          leadTimeDays: Option.some(3),
        });
        const left = yield* profiles.findCustomerProfiles({ eq: { partyId: twin.id } });
        expect(left.items).toEqual([]);
      }).pipe(as("ana")),
    );

    it.effect(
      "finds duplicates of a draft and of a stored party, never itself or a merged one",
      () =>
        Effect.gen(function* () {
          const parties = yield* Parties.Parties;
          const first = yield* parties.create({
            details: organisation("Café Harbour Pty Ltd"),
            identifiers: [taxNumber("123456")],
          });
          const second = yield* parties.create({
            details: organisation("Café Harbour"),
            contactMechanisms: [{ kind: "phone", value: "02 5550 1234" }],
          });
          yield* parties.create({ details: organisation("Harbour Paper Supplies") });
          const idsFor = (draft: Parameters<typeof parties.findDuplicates>[0]) =>
            Effect.map(parties.findDuplicates(draft), (found) =>
              found.map(({ party }) => party.id),
            );
          const draft = { details: organisation("Zenith"), identifiers: [taxNumber("123 456")] };
          expect(yield* idsFor(draft)).toEqual([first.id]);
          expect(yield* idsFor(first)).toEqual([second.id]);
          yield* parties.merge(second.id, [first.id]);
          expect(yield* idsFor({ details: organisation("Café Harbour") })).toEqual([second.id]);
        }).pipe(as("ana")),
    );
  });

export const snapshotSuite = (store: Store): void =>
  suite(store)("Parties.snapshot", (it) => {
    it.effect("takes what the purpose and the company's profile ask for", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const profiles = yield* Profiles.Profiles;
        const company = yield* newCompany("Ours Pty Ltd");
        const party = yield* parties.create({
          details: organisation("Acme Pty Ltd", "Acme"),
          identifiers: [taxNumber("123456")],
          addresses: [
            { type: "postal", address: address("PO Box 1") },
            { type: "billing", address: address("1 First St") },
            { type: "billing", address: address("2 Second St") },
          ],
          contactMechanisms: [
            { kind: "email", value: "hello@example.com" },
            { kind: "email", value: "accounts@example.com", purpose: "Billing" },
            { kind: "phone", value: "02 5550 1234" },
          ],
        });
        const second = yield* Effect.fromNullishOr(party.addresses[2]);
        yield* profiles.setCustomerProfile(company.id, party.id, { billingAddressId: second.id });
        const from = Country.CountryCode.make("AU");
        const billing = yield* parties.snapshot(party.id, { purpose: "billing", from });
        expect(billing).toMatchObject({
          partyId: party.id,
          displayName: "Acme",
          legalName: "Acme Pty Ltd",
          identifiers: [{ value: "123456" }],
          addressLines: ["1 First St", "Sydney NSW 2000"],
          email: Option.some("accounts@example.com"),
          phone: Option.some("02 5550 1234"),
        });
        const linesFor = (options: Parameters<typeof parties.snapshot>[1]) =>
          Effect.map(parties.snapshot(party.id, options), ({ addressLines }) => addressLines[0]);
        const companyId = company.id;
        expect(yield* linesFor({ purpose: "billing", companyId })).toBe("2 Second St");
        expect(yield* linesFor({ purpose: "remittance", companyId })).toBe("1 First St");
        const shipping = yield* parties.snapshot(party.id, { purpose: "shipping" });
        expect(shipping).toMatchObject({
          address: Option.none(),
          addressLines: [],
          email: Option.some("hello@example.com"),
        });
        // An address the profile names but the party no longer has gives way to the default.
        yield* parties.removeAddress(party.id, second.id);
        expect(yield* linesFor({ purpose: "billing", companyId })).toBe("1 First St");
      }).pipe(as("ana")),
    );
  });
