import { eventsOf } from "../trail.fixtures.ts";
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
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as ProfileEvent from "@thomasfosterau/effect-biz/party/ProfileEvent";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";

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

/** The party services over the authoriser given, for a store to be provided to. */
export const layerWith = (authorizer: Layer.Layer<Auth.Authorizer.Authorizer>) =>
  Layer.merge(Parties.layer, Profiles.layer).pipe(
    Layer.provideMerge(EventRecorder.layer),
    Layer.provideMerge(Id.layerSequential),
    Layer.provide([Localisation.layer([locale]), Extension.layer([Loyalty, Birthday]), authorizer]),
  );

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
        types: [...eventsOf(PartyEvent), ...eventsOf(ProfileEvent)].map(({ type }) => type),
      },
    ],
    limit: 500,
    leaseFor: "1 minute",
  });
  if (!Array.isReadonlyArrayNonEmpty(claims)) return [];
  yield* Effect.forEach(claims, outbox.markDispatched, { concurrency: 1, discard: true });

  return Array.appendAll(
    Array.map(claims, ({ envelope }) => envelope),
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
export const newParty = Effect.fn("newParty")(function* () {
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

/** A party with these fields in place of its own. */
export const withFields = (
  party: Party.Party,
  fields: Partial<Omit<ConstructorParameters<typeof Party.Party>[0], "id" | "audit">>,
) => new Party.Party({ ...Struct.omit(party, []), ...fields });

/** A company of the current tenant. */
export const newCompany = (legalName: string) =>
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
