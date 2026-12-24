/**
 * What the HTTP and RPC surfaces share: the requests of the lists, what a
 * search for duplicates takes and returns, and each call as the caller.
 */
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Duplicate from "../Duplicate.js";
import * as Parties from "../Parties.js";
import * as Party from "../Party.js";
import * as Profiles from "../Profiles.js";

/**
 * How a request is decoded: a name nobody reads is refused. Dropped, a
 * misspelt condition would list every party, and a misspelt version would
 * change whatever is stored.
 */
export const requestOptions = { onExcessProperty: "error" } as const;

/** What a list of parties may be filtered and sorted by. */
export const ListParties = Api.listRequest({
  filter: { displayName: Party.Party.fields.displayName },
  range: {},
  sort: ["displayName"],
});

const Kind = Schema.Literals(["Organisation", "Person"]);

/** What the parties of a list hold: the conditions of `PartyRepository.PartyQuery`, but those on extensions. */
export const Holding = Schema.Struct({
  kind: Schema.optionalKey(Kind),
  role: Schema.optionalKey(Party.Role),
  tag: Schema.optionalKey(Schema.String),
  identifier: Schema.optionalKey(Schema.Struct(Identifier.Identifier.fields)),
  email: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
  relatedTo: Schema.optionalKey(Party.PartyId),
  account: Schema.optionalKey(Party.Account),
  mergedInto: Schema.optionalKey(Party.PartyId),
});

export type Holding = typeof Holding.Type;

/** A list of parties, with every condition a caller can write down. */
export const SearchParties = Schema.Struct({
  ...ListParties.fields,
  holding: Schema.optionalKey(Holding),
});

export type SearchParties = typeof SearchParties.Type;

/** What a list of customer profiles may be filtered and sorted by. */
export const ListCustomerProfiles = Api.listRequest({
  filter: { companyId: Tenancy.CompanyId, partyId: Party.PartyId, onCreditHold: Schema.Boolean },
  range: {},
  sort: ["companyId", "partyId"],
});

/** What a list of supplier profiles may be filtered and sorted by. */
export const ListSupplierProfiles = Api.listRequest({
  filter: { companyId: Tenancy.CompanyId, partyId: Party.PartyId },
  range: {},
  sort: ["companyId", "partyId"],
});

/** What duplicates are looked for by: `Duplicate.Draft`. */
export const Draft = Schema.Struct({
  id: Schema.optionalKey(Party.PartyId),
  details: Party.Details,
  identifiers: Schema.optionalKey(Party.Party.fields.identifiers),
  contactMechanisms: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ kind: Party.ContactKind, value: Party.ContactMechanism.fields.value }),
    ),
  ),
});

/** Why a party may be the draft's. */
const Reason = Schema.Literals([
  "identifier",
  "name",
  "email",
  "phone",
  "email-domain",
]) satisfies Schema.Codec<Duplicate.Reason>;

export type Draft = typeof Draft.Type;

/** How likely a party is to be the draft's, and why. */
export const likeness = {
  score: Schema.Finite,
  reasons: Schema.Array(Reason),
};

/** What a snapshot is taken for: `PartySnapshot.Options`. */
export const snapshotOptions = {
  purpose: Schema.Literals(["billing", "shipping", "remittance"]),
  companyId: Schema.optionalKey(Tenancy.CompanyId),
  from: Schema.optionalKey(Country.CountryCode),
};

/** Runs a call of the party service as the caller. */
export const withParties = <A, E extends BizError.BizError, R>(
  call: (parties: Parties.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Parties.Parties.use(call));

/** Runs a call of the profile service as the caller. */
export const withProfiles = <A, E extends BizError.BizError, R>(
  call: (profiles: Profiles.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Profiles.Profiles.use(call));

/** Runs a list of parties. */
export const findParties = ({ query, page, holding }: SearchParties) =>
  withParties((parties) => parties.find({ ...query, ...holding }, page));
