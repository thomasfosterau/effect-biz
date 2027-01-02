/**
 * The party module's JSON:API groups, without their handlers: what a client shares
 * with the host.
 * A browser loads it, so nothing here may need a service.
 *
 * @internal
 */

import * as Api from "../../Api.js";
import * as Audit from "../../Audit.js";
import * as JsonApi from "../../JsonApi.js";
import * as Page from "../../Page.js";
import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Party from "../Party.js";
import * as PartySnapshot from "../PartySnapshot.js";
import * as Profile from "../Profile.js";
import * as Requests from "./requests.js";

const equality = Filter.able(["eq", "in"]);

const partyFields = Party.Party.fields;

/** A party as a `parties` resource, for another module that answers with parties too. */
export const PartyResource = Resource.make("parties", {
  id: Party.PartyId,
  attributes: {
    ...Struct.omit(partyFields, ["id", "audit", "displayName", "relationships"]),
    displayName: partyFields.displayName.pipe(equality),
    /** `Party.relationships`: JSON:API keeps that name for its own. */
    relatedParties: partyFields.relationships,
  },
  meta: JsonApi.Meta,
});

const customerFields = Profile.CustomerProfile.fields;

const CustomerProfileResource = Resource.make("customer-profiles", {
  id: Profile.ProfileId,
  attributes: {
    ...Struct.omit(customerFields, ["id", "audit"]),
    companyId: customerFields.companyId.pipe(equality),
    partyId: customerFields.partyId.pipe(equality),
    onCreditHold: customerFields.onCreditHold.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const supplierFields = Profile.SupplierProfile.fields;

const SupplierProfileResource = Resource.make("supplier-profiles", {
  id: Profile.ProfileId,
  attributes: {
    ...Struct.omit(supplierFields, ["id", "audit"]),
    companyId: supplierFields.companyId.pipe(equality),
    partyId: supplierFields.partyId.pipe(equality),
  },
  meta: JsonApi.Meta,
});

/**
 * What an action answers with, named so that the OpenAPI document describes it
 * once. An endpoint serves a list of responses as they are given, and would
 * annotate a single one, which gives each endpoint a copy.
 */
const responseOf = <Document extends Schema.Top>(identifier: string, document: Document) =>
  [MediaType.asJsonApi(document.annotate({ identifier }), 200)] as const;

const PartyDocument = responseOf("PartyDocument", PartyResource.document());

const CustomerProfileDocument = responseOf(
  "CustomerProfileDocument",
  CustomerProfileResource.document(),
);

const SupplierProfileDocument = responseOf(
  "SupplierProfileDocument",
  SupplierProfileResource.document(),
);

const { version } = JsonApi.VersionPayload.fields.meta.fields;

export const partiesQuery = JsonApiQuery.schema(PartyResource, {
  filter: true,
  sort: ["displayName"],
  page: JsonApi.page,
  parameters: {
    ...JsonApi.listParameters,
    ...Struct.pick(Requests.holding, ["kind", "role", "tag", "relatedTo", "mergedInto"]),
    accountType: Schema.optionalKey(Party.Account.fields.type),
    accountId: Schema.optionalKey(Party.Account.fields.id),
  },
});

export const customerProfilesQuery = JsonApiQuery.schema(CustomerProfileResource, {
  filter: true,
  sort: ["companyId", "partyId"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

export const supplierProfilesQuery = JsonApiQuery.schema(SupplierProfileResource, {
  filter: true,
  sort: ["companyId", "partyId"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

/** What a command on a stored party or profile is refused with. */
const commandErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
] as const;

/** What a command with rules of its own is refused with. */
const ruleErrors = [...commandErrors, JsonApi.BusinessRuleViolation] as const;

/** What a command that gives a party something only one may have is refused with. */
const uniqueErrors = [...ruleErrors, JsonApi.AlreadyExists] as const;

/** Every command and query of `Parties` and `Profiles`. */
export const PartyGroup = Group.make("parties")
  .add(
    Endpoint.create(PartyResource, {
      identifier: "party.create",
      payload: Schema.Struct({
        data: Schema.Struct({ type: Schema.Literal("parties"), attributes: Party.CreateInput }),
      }),
      idempotency: true,
      error: [JsonApi.ValidationError, JsonApi.AlreadyExists, JsonApi.ConcurrencyConflict],
    }),
    Endpoint.collectionAction(PartyResource, "party.add-contact", {
      path: "/parties/add-contact",
      payload: JsonApi.actionPayload(Party.ContactInput.fields),
      success: PartyResource.collection({
        meta: Schema.Struct({ organisationId: Party.PartyId, personId: Party.PartyId }),
      }),
      idempotency: true,
      error: uniqueErrors,
    }),
    Endpoint.get(PartyResource, { identifier: "party.get", error: JsonApi.NotFound }),
    Endpoint.list(PartyResource, {
      identifier: "party.list",
      query: partiesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.collectionAction(PartyResource, "party.search", {
      path: "/parties/search",
      payload: Schema.Struct({ meta: Requests.SearchParties }),
      success: PartyResource.collection({
        meta: Schema.Struct({ nextCursor: Schema.OptionFromNullOr(Page.Cursor) }),
      }),
      error: JsonApi.ValidationError,
    }),
    Endpoint.collectionAction(PartyResource, "party.find-duplicates", {
      path: "/parties/find-duplicates",
      payload: JsonApi.actionPayload(Requests.draft),
      success: PartyResource.collection({
        meta: Schema.Struct({
          candidates: Schema.Array(Schema.Struct({ partyId: Party.PartyId, ...Requests.likeness })),
        }),
      }),
      error: JsonApi.ValidationError,
    }),
    Endpoint.update(PartyResource, {
      identifier: "party.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("parties"),
          id: Party.PartyId,
          attributes: Party.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: uniqueErrors,
    }),
    Endpoint.action(PartyResource, "party.add-role", {
      path: "/parties/:id/add-role",
      payload: JsonApi.actionPayload({ role: Party.Role, version }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.remove-role", {
      path: "/parties/:id/remove-role",
      payload: JsonApi.actionPayload({ role: Party.Role, version }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.add-address", {
      path: "/parties/:id/add-address",
      payload: JsonApi.actionPayload({ ...Party.AddressInput.fields, version }),
      idempotency: true,
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.update-address", {
      path: "/parties/:id/update-address",
      payload: JsonApi.actionPayload({
        addressId: Party.PartyAddressId,
        ...Party.AddressInput.fields,
        version,
      }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.remove-address", {
      path: "/parties/:id/remove-address",
      payload: JsonApi.actionPayload({ addressId: Party.PartyAddressId, version }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.add-contact-mechanism", {
      path: "/parties/:id/add-contact-mechanism",
      payload: JsonApi.actionPayload({ ...Party.ContactMechanismInput.fields, version }),
      idempotency: true,
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.update-contact-mechanism", {
      path: "/parties/:id/update-contact-mechanism",
      payload: JsonApi.actionPayload({
        contactMechanismId: Party.ContactMechanismId,
        ...Party.ContactMechanismInput.fields,
        version,
      }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.remove-contact-mechanism", {
      path: "/parties/:id/remove-contact-mechanism",
      payload: JsonApi.actionPayload({ contactMechanismId: Party.ContactMechanismId, version }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.relate", {
      path: "/parties/:id/relate",
      payload: JsonApi.actionPayload({ ...Party.RelationshipInput.fields, version }),
      success: PartyDocument,
      error: ruleErrors,
    }),
    Endpoint.action(PartyResource, "party.unrelate", {
      path: "/parties/:id/unrelate",
      payload: JsonApi.actionPayload({
        kind: Party.RelationshipKind,
        partyId: Party.PartyId,
        version,
      }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.link-account", {
      path: "/parties/:id/link-account",
      payload: JsonApi.actionPayload({ account: Party.Account, version }),
      success: PartyDocument,
      error: uniqueErrors,
    }),
    Endpoint.action(PartyResource, "party.unlink-account", {
      path: "/parties/:id/unlink-account",
      payload: JsonApi.actionPayload({ account: Party.Account, version }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.archive", {
      path: "/parties/:id/archive",
      payload: JsonApi.VersionPayload,
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.restore", {
      path: "/parties/:id/restore",
      payload: JsonApi.VersionPayload,
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.merge", {
      path: "/parties/:id/merge",
      payload: JsonApi.actionPayload({
        mergedIds: Schema.Array(Party.PartyId),
        choices: Schema.optionalKey(Party.MergeChoices),
        version,
      }),
      idempotency: true,
      success: PartyDocument,
      error: ruleErrors,
    }),
    Endpoint.get(PartyResource, {
      identifier: "party.snapshot",
      path: "/parties/:id/snapshot",
      query: Schema.Struct(Requests.snapshotOptions),
      success: JsonApi.actionPayload(PartySnapshot.PartySnapshot.fields),
      error: JsonApi.NotFound,
    }),
    Endpoint.get(CustomerProfileResource, {
      identifier: "customer-profile.get",
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
    Endpoint.list(CustomerProfileResource, {
      identifier: "customer-profile.list",
      query: customerProfilesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(CustomerProfileResource, "customer-profile.set", {
      path: "/customer-profiles/:id/set",
      payload: JsonApi.actionPayload({
        ...Profile.CustomerInput.fields,
        version: Schema.optionalKey(Audit.Version),
      }),
      success: CustomerProfileDocument,
      error: commandErrors,
    }),
    Endpoint.action(CustomerProfileResource, "customer-profile.place-on-credit-hold", {
      path: "/customer-profiles/:id/place-on-credit-hold",
      payload: JsonApi.VersionPayload,
      success: CustomerProfileDocument,
      error: commandErrors,
    }),
    Endpoint.action(CustomerProfileResource, "customer-profile.release-credit-hold", {
      path: "/customer-profiles/:id/release-credit-hold",
      payload: JsonApi.VersionPayload,
      success: CustomerProfileDocument,
      error: commandErrors,
    }),
    Endpoint.get(SupplierProfileResource, {
      identifier: "supplier-profile.get",
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
    Endpoint.list(SupplierProfileResource, {
      identifier: "supplier-profile.list",
      query: supplierProfilesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(SupplierProfileResource, "supplier-profile.set", {
      path: "/supplier-profiles/:id/set",
      payload: JsonApi.actionPayload({
        ...Profile.SupplierInput.fields,
        version: Schema.optionalKey(Audit.Version),
      }),
      success: SupplierProfileDocument,
      error: commandErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** {@link PartyGroup} as an API, for a client of it. */
export const PartyApi: HttpApi.HttpApi<"party", typeof PartyGroup> =
  HttpApi.make("party").add(PartyGroup);
