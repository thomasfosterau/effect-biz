import { expect } from "vite-plus/test";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import {
  address,
  as,
  newCompany,
  organisation,
  otherTenant,
  person,
  takeEvents,
} from "../../../core/tests/party/fixtures.ts";
import { type Store, suite } from "./stores.ts";

const aud = Currency.make("AUD");

const dollars = (amount: string) => Money.make(Decimal.make(amount), aud);

const makeCustomer = Effect.fn("makeCustomer")(function* () {
  const parties = yield* Parties.Parties;
  return yield* parties.create({
    details: organisation("Acme Pty Ltd"),
    roles: ["customer"],
    addresses: [{ type: "billing", address: address("1 First St") }],
  });
});

const typesOf = Effect.suspend(() =>
  Effect.map(takeEvents(), (events) => events.map(({ type }) => type)),
);

export const profilesSuite = (store: Store): void =>
  suite(store)("Profiles", (it) => {
    it.effect("keeps a customer's terms apart for each company", () =>
      Effect.gen(function* () {
        const profiles = yield* Profiles.Profiles;
        const party = yield* makeCustomer();
        const [first, second] = [yield* newCompany("First Pty Ltd"), yield* newCompany("Second")];
        const set = yield* profiles.setCustomerProfile(first.id, party.id, {
          currency: aud,
          creditLimit: dollars("5000"),
          group: "wholesale",
        });
        yield* profiles.setCustomerProfile(second.id, party.id, {});
        expect(set.id).toBe(Profile.profileIdOf(first.id, party.id));
        expect(yield* profiles.getCustomerProfile(first.id, party.id)).toEqual(set);
        const other = yield* profiles.getCustomerProfile(second.id, party.id);
        expect(other.creditLimit).toEqual(Option.none());
        const ofFirst = yield* profiles.findCustomerProfiles({ eq: { companyId: first.id } });
        expect(ofFirst.items).toEqual([set]);
        const elsewhere = profiles
          .getCustomerProfile(first.id, party.id)
          .pipe(as("ana", otherTenant));
        expect(yield* Effect.flip(elsewhere)).toMatchObject({ _tag: "NotFound" });
      }).pipe(as("ana")),
    );

    it.effect("replaces every term but the credit hold, and writes nothing when none change", () =>
      Effect.gen(function* () {
        const profiles = yield* Profiles.Profiles;
        const party = yield* makeCustomer();
        const { id } = yield* newCompany("First Pty Ltd");
        const terms = { creditLimit: dollars("5000"), group: "wholesale" };
        yield* profiles.setCustomerProfile(id, party.id, terms);
        const same = yield* profiles.setCustomerProfile(id, party.id, terms);
        expect(same.audit.version).toBe(1);
        yield* profiles.placeOnCreditHold(id, party.id);
        yield* profiles.placeOnCreditHold(id, party.id);
        const replaced = yield* profiles.setCustomerProfile(id, party.id, { currency: aud }, 2);
        expect(replaced).toMatchObject({
          onCreditHold: true,
          creditLimit: Option.none(),
          group: Option.none(),
          audit: { version: 3 },
        });
        const stale = yield* Effect.flip(profiles.setCustomerProfile(id, party.id, {}, 2));
        expect(stale).toMatchObject({ _tag: "ConcurrencyConflict" });
        expect(
          (yield* profiles.findCustomerProfiles({ eq: { onCreditHold: true } })).items,
        ).toEqual([replaced]);
        const released = yield* profiles.releaseCreditHold(id, party.id);
        expect(released.onCreditHold).toBe(false);
        expect(yield* typesOf).toEqual([
          "party.created",
          "party.customer-profile-set",
          "party.credit-hold-placed",
          "party.customer-profile-set",
          "party.credit-hold-released",
        ]);
      }).pipe(as("ana")),
    );

    it.effect("refuses terms that name what is not there", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const profiles = yield* Profiles.Profiles;
        const party = yield* makeCustomer();
        const other = yield* makeCustomer();
        const { id } = yield* newCompany("First Pty Ltd");
        const strangers = Option.map(Array.head(other.addresses), (each) => each.id);
        const addressId = yield* Effect.fromOption(strangers);
        const sam = yield* parties.create({ details: person("Sam", "Lee") });
        const set = (input: Profile.CustomerInput, partyId = party.id, companyId = id) =>
          Effect.flip(profiles.setCustomerProfile(companyId, partyId, input));
        expect([
          yield* set({ billingAddressId: addressId }),
          yield* set({ salesRepId: sam.id }),
          yield* set({ creditLimit: dollars("-1") }),
        ]).toEqual([
          BizError.invalid(["billingAddressId"], "Not an address of the party"),
          BizError.invalid(["salesRepId"], "Not an employee"),
          BizError.invalid(["creditLimit"], "Must not be negative"),
        ]);
        const nobody = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
        expect(yield* set({}, nobody)).toMatchObject({ _tag: "NotFound", entity: "Party" });
        const nowhere = Company.Company.fields.id.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
        expect(yield* set({}, party.id, nowhere)).toMatchObject({ entity: "Company" });
        yield* parties.archive(party.id);
        expect(yield* set({})).toMatchObject({ _tag: "InvalidTransition", from: "archived" });
        yield* parties.addRole(sam.id, "employee");
        const ok = yield* profiles.setCustomerProfile(id, other.id, {
          salesRepId: sam.id,
          billingAddressId: addressId,
        });
        expect(ok.salesRepId).toEqual(Option.some(sam.id));
      }).pipe(as("ana")),
    );

    it.effect("sets a supplier's terms, and replaces them", () =>
      Effect.gen(function* () {
        const profiles = yield* Profiles.Profiles;
        const party = yield* makeCustomer();
        const { id } = yield* newCompany("First Pty Ltd");
        yield* profiles.setSupplierProfile(id, party.id, { leadTimeDays: 5 });
        const set = yield* profiles.setSupplierProfile(id, party.id, {
          leadTimeDays: 7,
          minimumOrder: dollars("250"),
        });
        expect(yield* profiles.getSupplierProfile(id, party.id)).toEqual(set);
        expect((yield* profiles.findSupplierProfiles({})).items).toEqual([set]);
        expect([set.leadTimeDays, set.audit.version]).toEqual([Option.some(7), 2]);
        const none = yield* Effect.flip(profiles.placeOnCreditHold(id, party.id));
        expect(none).toMatchObject({ _tag: "NotFound", entity: "CustomerProfile" });
      }).pipe(as("ana")),
    );
  });

const model = Authorization.model({
  principals: ["User"],
  catalogues: [Parties.actions, Profiles.customerActions, Profiles.supplierActions],
});

const policies = [
  Auth.Policy.permit({
    id: "staff-set-up",
    principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
  }),
];

export const profilesPolicySuite = (store: Store): void =>
  suite(store, Layer.orDie(Auth.Authorizer.Authorizer.layer({ policies, model })))(
    "Profiles under a policy",
    (it) => {
      it.effect("asks for its action before every command and read", () =>
        Effect.gen(function* () {
          const profiles = yield* Profiles.Profiles;
          const [party, company] = yield* Effect.all([makeCustomer(), newCompany("First")], {
            concurrency: 1,
          }).pipe(as("ana"));
          const calls = {
            getCustomerProfile: Effect.asVoid(profiles.getCustomerProfile(company.id, party.id)),
            findCustomerProfiles: Effect.asVoid(profiles.findCustomerProfiles({})),
            setCustomerProfile: Effect.asVoid(
              profiles.setCustomerProfile(company.id, party.id, {}),
            ),
            placeOnCreditHold: Effect.asVoid(profiles.placeOnCreditHold(company.id, party.id)),
            releaseCreditHold: Effect.asVoid(profiles.releaseCreditHold(company.id, party.id)),
            getSupplierProfile: Effect.asVoid(profiles.getSupplierProfile(company.id, party.id)),
            findSupplierProfiles: Effect.asVoid(profiles.findSupplierProfiles({})),
            setSupplierProfile: Effect.asVoid(
              profiles.setSupplierProfile(company.id, party.id, {}),
            ),
          };
          // Every method of the service, so a new one cannot be missed.
          expect(Record.keys(calls).toSorted()).toEqual(Record.keys({ ...profiles }).toSorted());
          const actions = yield* Effect.forEach(
            Record.values(calls),
            (call) =>
              call.pipe(
                Effect.as("allowed"),
                Effect.catchTag("Forbidden", ({ action }) => Effect.succeed(action)),
              ),
            { concurrency: 1 },
          ).pipe(as("reader"));
          expect(actions).toEqual([
            "customer-profile:read",
            "customer-profile:list",
            "customer-profile:set",
            "customer-profile:place-hold",
            "customer-profile:release-hold",
            "supplier-profile:read",
            "supplier-profile:list",
            "supplier-profile:set",
          ]);
        }),
      );
    },
  );
