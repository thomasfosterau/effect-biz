/**
 * The profile service: the terms each of a tenant's companies trades with a
 * party on.
 *
 * Its commands work as `./Parties`' do: each validates its input, authorises
 * it as the `CurrentPrincipal` ({@link customerActions},
 * {@link supplierActions}), then commits its change and its event
 * (`./ProfileEvent`) in one unit of work, and takes the version the caller
 * loaded as an optional last argument.
 *
 * It holds a credit limit and a hold, but does not know what a customer owes:
 * the module that sells on credit compares the two.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as PartyCommands from "./internal/commands.js";
import * as Commands from "./internal/profileCommands.js";
import type * as Parties from "./Parties.js";
import * as Party from "./Party.js";
import * as PartyRepository from "./PartyRepository.js";
import * as Profile from "./Profile.js";
import * as ProfileEvent from "./ProfileEvent.js";
import * as ProfileRepository from "./ProfileRepository.js";

type CustomerVerb = "read" | "list" | "set" | "place-hold" | "release-hold";

type SupplierVerb = "read" | "list" | "set";

/**
 * The actions on a customer profile (`CustomerProfile::"<company id>.<party id>"`),
 * for the host's `AuthorizationModel`. `customer-profile:list` is on
 * `CustomerProfile::"*"` and grants every one of the tenant's.
 */
export const customerActions: Authorization.Catalogue<"customer-profile", CustomerVerb> =
  Authorization.catalogue({
    resource: "customer-profile",
    entityType: Profile.CUSTOMER_ENTITY,
    verbs: ["read", "list", "set", "place-hold", "release-hold"],
  });

/** The actions on a supplier profile, as {@link customerActions} are on a customer's. */
export const supplierActions: Authorization.Catalogue<"supplier-profile", SupplierVerb> =
  Authorization.catalogue({
    resource: "supplier-profile",
    entityType: Profile.SUPPLIER_ENTITY,
    verbs: ["read", "list", "set"],
  });

/** What reading one profile fails with. */
type ReadError = BizError.Forbidden | BizError.Unavailable | BizError.NotFound;

/** What reading a page of profiles fails with. */
type FindError = BizError.Forbidden | BizError.Unavailable | BizError.ValidationError;

/** The profile service's shape. A party with no profile with the company is `NotFound`. */
export interface Service {
  /** The party's terms as a customer of the company. */
  readonly getCustomerProfile: (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
  ) => Effect.Effect<Profile.CustomerProfile, ReadError, Parties.CallContext>;
  /** One page of the customer profiles that match: a party's, a company's, those on credit hold. */
  readonly findCustomerProfiles: (
    query: Query.Query<Profile.CustomerProfile>,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Profile.CustomerProfile>, FindError, Parties.CallContext>;
  /**
   * Creates the party's customer profile with the company, or replaces all of
   * its terms. A credit hold stays as it is. The company and the party must
   * exist and be active, each address must be one of the party's, and the
   * sales rep must be an employee.
   */
  readonly setCustomerProfile: (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
    input: Profile.CustomerInput,
    version?: number,
  ) => Effect.Effect<Profile.CustomerProfile, Parties.CommandError, Parties.CallContext>;
  /** Refuses the customer new credit with the company; one already held changes nothing. */
  readonly placeOnCreditHold: (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
    version?: number,
  ) => Effect.Effect<Profile.CustomerProfile, Parties.CommandError, Parties.CallContext>;
  /** Ends a credit hold; a customer not held changes nothing. */
  readonly releaseCreditHold: (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
    version?: number,
  ) => Effect.Effect<Profile.CustomerProfile, Parties.CommandError, Parties.CallContext>;
  /** The party's terms as a supplier of the company. */
  readonly getSupplierProfile: (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
  ) => Effect.Effect<Profile.SupplierProfile, ReadError, Parties.CallContext>;
  /** One page of the supplier profiles that match. */
  readonly findSupplierProfiles: (
    query: Query.Query<Profile.SupplierProfile>,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Profile.SupplierProfile>, FindError, Parties.CallContext>;
  /** Creates the party's supplier profile with the company, or replaces all of its terms. */
  readonly setSupplierProfile: (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
    input: Profile.SupplierInput,
    version?: number,
  ) => Effect.Effect<Profile.SupplierProfile, Parties.CommandError, Parties.CallContext>;
}

/**
 * The profile service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Profiles extends Context.Service<Profiles, Service>()(
  "@effect-biz-party/Profiles/Profiles",
) {}

/** The services the profile service is built from. */
interface Dependencies {
  readonly profiles: ProfileRepository.ProfileRepository["Service"];
  readonly parties: PartyRepository.PartyRepository["Service"];
  readonly companies: Company.CompanyRepository["Service"];
  readonly unitOfWork: UnitOfWork.UnitOfWork["Service"];
  readonly recorder: EventRecorder.EventRecorder["Service"];
  readonly authorizer: Auth.Authorizer.Authorizer["Service"];
}

/** Checks a command's input against its schema, for a caller the types did not hold. */
const validated = <A>(schema: Schema.Codec<A, unknown>, input: A) =>
  BizError.decodeUnknown(Schema.toType(schema))(input);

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
  Option.isNone(addressId) || Arr.some(party.addresses, ({ id }) => id === addressId.value)
    ? Effect.void
    : Effect.fail(BizError.invalid([field], "Not an address of the party"));

const serviceOf = ({
  profiles: { customers, suppliers },
  parties,
  companies,
  unitOfWork,
  recorder,
  authorizer,
}: Dependencies): Service => {
  const authorize = (action: Authorization.ActionId, entity: string, id: string) =>
    Effect.provideService(
      Authorization.authorize(action, Auth.Entity.ref(entity, id)),
      Auth.Authorizer.Authorizer,
      authorizer,
    );
  const onCustomer = (verb: CustomerVerb, id: string) =>
    authorize(customerActions.action(verb), Profile.CUSTOMER_ENTITY, id);
  const onSupplier = (verb: SupplierVerb, id: string) =>
    authorize(supplierActions.action(verb), Profile.SUPPLIER_ENTITY, id);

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
      Arr.some(found, (rep) => Party.isPerson(rep) && rep.roles.includes("employee"))
        ? Effect.void
        : Effect.fail(BizError.invalid(["salesRepId"], "Not an employee")),
    );

  /** A command on a stored customer profile, for those that only change its hold. */
  const changeHold = (
    verb: "place-hold" | "release-hold",
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
    version?: number,
  ) => {
    const id = Profile.profileIdOf(companyId, partyId);
    const command = verb === "place-hold" ? new Commands.PlaceHold() : new Commands.ReleaseHold();
    return onCustomer(verb, id).pipe(
      Effect.andThen(
        UnitOfWork.within(
          unitOfWork,
          customers.execute(Commands.customerAggregate, id, command, version),
        ),
      ),
      Effect.catchTag("AlreadyExists", Effect.die),
      Effect.provideService(EventRecorder.EventRecorder, recorder),
    );
  };

  return {
    getCustomerProfile: Effect.fn("Profiles.getCustomerProfile")(function* (companyId, partyId) {
      const id = Profile.profileIdOf(companyId, partyId);
      yield* onCustomer("read", id);
      return yield* customers.get(id);
    }),
    findCustomerProfiles: Effect.fn("Profiles.findCustomerProfiles")(function* (query, request) {
      yield* onCustomer("list", "*");
      return yield* customers.find(query, request);
    }),
    setCustomerProfile: Effect.fn("Profiles.setCustomerProfile")(
      function* (companyId, partyId, raw, version) {
        const input = yield* validated(Profile.CustomerInput, raw);
        const id = Profile.profileIdOf(companyId, partyId);
        yield* onCustomer("set", id);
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
            if (version !== undefined || Arr.isReadonlyArrayNonEmpty(stored)) {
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
    placeOnCreditHold: Effect.fn("Profiles.placeOnCreditHold")(
      function* (companyId, partyId, version) {
        return yield* changeHold("place-hold", companyId, partyId, version);
      },
    ),
    releaseCreditHold: Effect.fn("Profiles.releaseCreditHold")(
      function* (companyId, partyId, version) {
        return yield* changeHold("release-hold", companyId, partyId, version);
      },
    ),
    getSupplierProfile: Effect.fn("Profiles.getSupplierProfile")(function* (companyId, partyId) {
      const id = Profile.profileIdOf(companyId, partyId);
      yield* onSupplier("read", id);
      return yield* suppliers.get(id);
    }),
    findSupplierProfiles: Effect.fn("Profiles.findSupplierProfiles")(function* (query, request) {
      yield* onSupplier("list", "*");
      return yield* suppliers.find(query, request);
    }),
    setSupplierProfile: Effect.fn("Profiles.setSupplierProfile")(
      function* (companyId, partyId, raw, version) {
        const input = yield* validated(Profile.SupplierInput, raw);
        const id = Profile.profileIdOf(companyId, partyId);
        yield* onSupplier("set", id);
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
            if (version !== undefined || Arr.isReadonlyArrayNonEmpty(stored)) {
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

/** What {@link layer} requires. */
type Requirements =
  | ProfileRepository.ProfileRepository
  | PartyRepository.PartyRepository
  | Company.CompanyRepository
  | UnitOfWork.UnitOfWork
  | EventRecorder.EventRecorder
  | Auth.Authorizer.Authorizer;

/** The {@link Profiles} service. Give it the same repositories, unit of work and recorder as `Parties.layer`. */
export const layer: Layer.Layer<Profiles, never, Requirements> = Layer.effect(
  Profiles,
  Effect.map(
    Effect.all(
      {
        profiles: Effect.service(ProfileRepository.ProfileRepository),
        parties: Effect.service(PartyRepository.PartyRepository),
        companies: Effect.service(Company.CompanyRepository),
        unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
        recorder: Effect.service(EventRecorder.EventRecorder),
        authorizer: Effect.service(Auth.Authorizer.Authorizer),
      },
      { concurrency: 1 },
    ),
    serviceOf,
  ),
);
