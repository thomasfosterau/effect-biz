import * as Auth from "@thomasfosterau/effect-auth";
import * as Address from "@thomasfosterau/effect-biz/Address";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as PersonalData from "@thomasfosterau/effect-biz/PersonalData";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Parties from "../src/Parties.ts";
import * as Party from "../src/Party.ts";
import * as PartyEvent from "../src/PartyEvent.ts";
import * as ProfileEvent from "../src/ProfileEvent.ts";
import * as Profiles from "../src/Profiles.ts";
import * as PartyRepository from "../src/PartyRepository.ts";
import * as ProfileRepository from "../src/ProfileRepository.ts";

/** The tenant most cases run under. */
export const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");

/** Another tenant. */
export const otherTenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");

const AU = Country.CountryCode.make("AU");

/** A fake locale: six-digit tax numbers written with spaces, and four-digit postcodes. */
const locale: Localisation.Locale = {
  identifierSchemes: [
    {
      scheme: "AU.TEST",
      normalise: (value) => value.replaceAll(" ", ""),
      validate: (value) => /^\d{6}$/.test(value),
    },
  ],
  addressFormats: [{ country: AU, postcode: (postcode) => /^\d{4}$/.test(postcode) }],
};

/** A host's extension with nothing personal in it. */
export const Loyalty = Extension.make({
  entity: Party.ENTITY,
  namespace: "acme.loyalty",
  schema: Schema.Struct({ tier: Schema.Literals(["silver", "gold"]) }),
});

/** A host's extension that is personal. */
export const Birthday = Extension.make({
  entity: Party.ENTITY,
  namespace: "acme.birthday",
  schema: Schema.String.pipe(PersonalData.annotate("identity")),
});

/** The party service in memory over the authoriser given, with the outbox and repository exposed. */
export const layerWith = (authorizer: Layer.Layer<Auth.Authorizer.Authorizer>) =>
  Layer.merge(Parties.layer, Profiles.layer).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        PartyRepository.layerMemory,
        ProfileRepository.layerMemory,
        UnitOfWork.layerMemory,
        EventRecorder.layer,
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(Outbox.layerMemory, Id.layerSequential, Company.layerMemory)),
    Layer.provide([Localisation.layer([locale]), Extension.layer([Loyalty, Birthday]), authorizer]),
  );

/** The same, allowing everything. */
export const layerPermissive = layerWith(Authorization.layerPermissive);

/** Runs an effect as a user of a tenant. */
export const as =
  (user: string, tenantId = tenant) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", user)),
      Tenancy.withTenant(tenantId),
    );

/**
 * Takes every event recorded for the tenant, in order. An aggregate's next event is claimable only
 * once the last is dispatched, so this drains the outbox a round at a time.
 */
export const takeEvents = Effect.fn("takeEvents")(function* (): Effect.fn.Return<
  ReadonlyArray<DomainEvent.Envelope>,
  BizError.Unavailable,
  Outbox.Outbox
> {
  const outbox = yield* Outbox.Outbox;
  const claims = yield* outbox.claimBatch({
    owner: "test",
    subscriptions: [
      {
        name: "test",
        types: [...R.values(PartyEvent), ...R.values(ProfileEvent)].map(({ type }) => type),
      },
    ],
    limit: 500,
    leaseFor: "1 minute",
  });
  if (!Arr.isReadonlyArrayNonEmpty(claims)) return [];
  yield* Effect.forEach(claims, outbox.markDispatched, { concurrency: 1, discard: true });
  return Arr.appendAll(
    Arr.map(claims, ({ envelope }) => envelope),
    yield* takeEvents(),
  );
});

/** An organisation's details. */
export const organisation = (legalName: string, ...tradingNames: ReadonlyArray<string>) =>
  new Party.Organisation({ legalName, tradingNames });

/** A person's details. */
export const person = (givenName: string, familyName: string) =>
  new Party.Person({
    givenName,
    familyName: Option.some(familyName),
    preferredName: Option.none(),
  });

/** An address in the fake locale's country. */
export const address = (line: string, postcode = "2000") =>
  new Address.Address({
    lines: [line],
    locality: Option.some("Sydney"),
    subdivision: Option.some("NSW"),
    postcode: Option.some(postcode),
    country: AU,
  });

/** An organisation with every other field empty, at version 1. */
export const makeParty = Effect.fn("makeParty")(function* () {
  return new Party.Party({
    id: yield* Id.generate(Party.PartyId),
    displayName: "Example",
    details: organisation("Example Pty Ltd"),
    roles: [],
    identifiers: [],
    addresses: [],
    contactMechanisms: [],
    relationships: [],
    accounts: [],
    tags: [],
    extensions: {},
    mergedInto: Option.none(),
    audit: yield* Audit.created,
  });
});

/** A company of the current tenant. */
export const makeCompany = (legalName: string) =>
  Company.create({
    legalName,
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: Currency.make("AUD"),
    country: AU,
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
  }).pipe(Effect.provideService(Identifier.IdentifierSchemes, Identifier.makeSchemes([])));
