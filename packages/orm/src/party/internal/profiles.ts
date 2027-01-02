/** What `Profiles` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as ProfileEvent from "@thomasfosterau/effect-biz/party/ProfileEvent";
import type * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import {
  PartyCommands,
  ProfileCommands as Commands,
} from "@thomasfosterau/effect-biz/party/ProviderInternal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { PartyStores } from "./stores.js";

const dependencies = Effect.all(
  {
    parties: PartyStores.from("parties"),
    profiles: PartyStores.from("profiles"),
    companies: Effect.service(Company.CompanyRepository),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
  },
  { concurrency: 1 },
);

/** Refuses an archived entity: no terms are set with it. */
const ensureActive = (
  entity: string,
  row: Audit.Audited,
): Effect.Effect<void, BizError.InvalidTransition> =>
  Audit.isArchived(row)
    ? Effect.fail(
        new BizError.InvalidTransition({
          entity,
          id: row.id,
          from: "archived",
          command: "setProfile",
        }),
      )
    : Effect.void;

/** Refuses an address that is not the party's. */
const checkAddress = (
  party: Party.Party,
  field: string,
  addressId: Option.Option<Party.PartyAddressId>,
) =>
  Option.isNone(addressId) || Array.some(party.addresses, ({ id }) => id === addressId.value)
    ? Effect.void
    : Effect.fail(BizError.invalid([field], "Not an address of the party"));

const serviceOf = ({
  parties,
  profiles: { customers, suppliers },
  companies,
  unitOfWork,
  recorder,
}: Effect.Success<typeof dependencies>): Profiles.Implementation => {
  /** The party, once it and the company are known to be the tenant's and active. */
  const loadParty = Effect.fnUntraced(function* (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
  ) {
    yield* Effect.flatMap(companies.get(companyId), (company) => ensureActive("Company", company));
    const party = yield* parties.get(partyId);
    yield* ensureActive(Party.ENTITY, party);
    return yield* PartyCommands.ensureNotMerged(party, "setProfile");
  });

  const checkSalesRep = (salesRepId: Party.PartyId) =>
    Effect.flatMap(parties.getMany([salesRepId]), (found) =>
      Array.some(found, (rep) => Party.isPerson(rep) && rep.roles.includes("employee"))
        ? Effect.void
        : Effect.fail(BizError.invalid(["salesRepId"], "Not an employee")),
    );

  /** A command on a stored customer profile, for those that only change its hold. */
  const changeHold =
    (command: () => Commands.PlaceHold | Commands.ReleaseHold) =>
    (companyId: Tenancy.CompanyId, partyId: Party.PartyId, version?: number) =>
      UnitOfWork.within(
        unitOfWork,
        customers.execute(
          Commands.customerAggregate,
          Profile.profileIdOf(companyId, partyId),
          command(),
          version,
        ),
      ).pipe(
        Effect.catchTag("AlreadyExists", Effect.die),
        Effect.provideService(EventRecorder.EventRecorder, recorder),
      );

  return {
    getCustomerProfile: (companyId, partyId) =>
      customers.get(Profile.profileIdOf(companyId, partyId)),
    findCustomerProfiles: (query, request) => customers.find(query, request),
    setCustomerProfile: Effect.fn("Profiles.setCustomerProfile")(
      function* (companyId, partyId, input, version) {
        const id = Profile.profileIdOf(companyId, partyId);
        return yield* UnitOfWork.within(
          unitOfWork,
          Effect.gen(function* () {
            const party = yield* loadParty(companyId, partyId);
            yield* checkAddress(
              party,
              "billingAddressId",
              Option.fromUndefinedOr(input.billingAddressId),
            );
            yield* checkAddress(
              party,
              "shippingAddressId",
              Option.fromUndefinedOr(input.shippingAddressId),
            );
            if (input.salesRepId !== undefined) yield* checkSalesRep(input.salesRepId);
            const stored = yield* customers.getMany([id]);
            if (version !== undefined || Array.isReadonlyArrayNonEmpty(stored)) {
              return yield* customers.execute(
                Commands.customerAggregate,
                id,
                new Commands.SetCustomer({ input }),
                version,
              );
            }
            const profile = new Profile.CustomerProfile({
              id,
              companyId,
              partyId,
              ...Commands.customerTerms(input),
              onCreditHold: false,
              audit: yield* Audit.created,
            });
            yield* customers.insert(profile);
            yield* recorder.record(
              ProfileEvent.CustomerProfileSet.of({
                aggregate: { kind: Profile.CUSTOMER_ENTITY, id, version: profile.audit.version },
                payload: Commands.payloadOf(profile),
              }),
            );

            return profile;
          }),
        ).pipe(
          Effect.catchTag("AlreadyExists", Effect.die),
          Effect.provideService(EventRecorder.EventRecorder, recorder),
        );
      },
    ),
    placeOnCreditHold: changeHold(() => new Commands.PlaceHold()),
    releaseCreditHold: changeHold(() => new Commands.ReleaseHold()),
    getSupplierProfile: (companyId, partyId) =>
      suppliers.get(Profile.profileIdOf(companyId, partyId)),
    findSupplierProfiles: (query, request) => suppliers.find(query, request),
    setSupplierProfile: Effect.fn("Profiles.setSupplierProfile")(
      function* (companyId, partyId, input, version) {
        const id = Profile.profileIdOf(companyId, partyId);
        return yield* UnitOfWork.within(
          unitOfWork,
          Effect.gen(function* () {
            const party = yield* loadParty(companyId, partyId);
            yield* checkAddress(
              party,
              "remittanceAddressId",
              Option.fromUndefinedOr(input.remittanceAddressId),
            );
            const stored = yield* suppliers.getMany([id]);
            if (version !== undefined || Array.isReadonlyArrayNonEmpty(stored)) {
              return yield* suppliers.execute(
                Commands.supplierAggregate,
                id,
                new Commands.SetSupplier({ input }),
                version,
              );
            }
            const profile = new Profile.SupplierProfile({
              id,
              companyId,
              partyId,
              ...Commands.supplierTerms(input),
              audit: yield* Audit.created,
            });
            yield* suppliers.insert(profile);
            yield* recorder.record(
              ProfileEvent.SupplierProfileSet.of({
                aggregate: { kind: Profile.SUPPLIER_ENTITY, id, version: profile.audit.version },
                payload: Commands.payloadOf(profile),
              }),
            );

            return profile;
          }),
        ).pipe(
          Effect.catchTag("AlreadyExists", Effect.die),
          Effect.provideService(EventRecorder.EventRecorder, recorder),
        );
      },
    ),
  };
};

/** The implementation of `Profiles` over the stores. */
export const profiles = Effect.map(dependencies, serviceOf);
