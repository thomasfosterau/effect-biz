/**
 * The party and profile services over JSON:API: {@link PartyGroup} and its
 * handlers, {@link partyHandlers}.
 *
 * A party is a `parties` resource, and its profiles are `customer-profiles`
 * and `supplier-profiles`. A URL ends up in access logs, so a search by what
 * identifies or reaches a person is `POST /parties/search`, not a parameter
 * of the list.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the package does.
 *
 * See {@link partyHandlers} for an example.
 *
 * @module
 */

import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Page from "@thomasfosterau/effect-biz/Page";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import type * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Internal from "./internal/api.js";
import type * as Parties from "./Parties.js";
import * as Party from "./Party.js";
import * as PartySnapshot from "./PartySnapshot.js";
import * as Profile from "./Profile.js";
import type * as Profiles from "./Profiles.js";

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

/** A party, as the {@link PartyResource} a handler answers with. */
export const partyOf = (party: Party.Party): typeof PartyResource.Type => ({
  type: "parties",
  id: party.id,
  attributes: {
    ...Struct.omit(party, ["id", "audit", "relationships"]),
    relatedParties: party.relationships,
  },
  meta: JsonApi.metaOf(party),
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

const customerProfileOf = (profile: Profile.CustomerProfile) => ({
  type: "customer-profiles" as const,
  id: profile.id,
  attributes: Struct.omit(profile, ["id", "audit"]),
  meta: JsonApi.metaOf(profile),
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

const supplierProfileOf = (profile: Profile.SupplierProfile) => ({
  type: "supplier-profiles" as const,
  id: profile.id,
  attributes: Struct.omit(profile, ["id", "audit"]),
  meta: JsonApi.metaOf(profile),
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

/** An action's payload: its input, in the document's `meta`. */
const actionPayload = <Fields extends Schema.Struct.Fields>(input: Fields) =>
  Schema.Struct({ meta: Schema.Struct(input) });

const { version } = JsonApi.VersionPayload.fields.meta.fields;

const partiesQuery = JsonApiQuery.schema(PartyResource, {
  filter: true,
  sort: ["displayName"],
  page: JsonApi.page,
  parameters: {
    ...JsonApi.listParameters,
    ...Struct.pick(Internal.Holding.fields, ["kind", "role", "tag", "relatedTo", "mergedInto"]),
    accountType: Schema.optionalKey(Party.Account.fields.type),
    accountId: Schema.optionalKey(Party.Account.fields.id),
  },
});

const customerProfilesQuery = JsonApiQuery.schema(CustomerProfileResource, {
  filter: true,
  sort: ["companyId", "partyId"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

const supplierProfilesQuery = JsonApiQuery.schema(SupplierProfileResource, {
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
      payload: actionPayload(Party.ContactInput.fields),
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
      payload: Schema.Struct({ meta: Internal.SearchParties }),
      success: PartyResource.collection({
        meta: Schema.Struct({ nextCursor: Schema.OptionFromNullOr(Page.Cursor) }),
      }),
      error: JsonApi.ValidationError,
    }),
    Endpoint.collectionAction(PartyResource, "party.find-duplicates", {
      path: "/parties/find-duplicates",
      payload: actionPayload(Internal.Draft.fields),
      success: PartyResource.collection({
        meta: Schema.Struct({
          candidates: Schema.Array(Schema.Struct({ partyId: Party.PartyId, ...Internal.likeness })),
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
      payload: actionPayload({ role: Party.Role, version }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.remove-role", {
      path: "/parties/:id/remove-role",
      payload: actionPayload({ role: Party.Role, version }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.add-address", {
      path: "/parties/:id/add-address",
      payload: actionPayload({ ...Party.AddressInput.fields, version }),
      idempotency: true,
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.update-address", {
      path: "/parties/:id/update-address",
      payload: actionPayload({
        addressId: Party.PartyAddressId,
        ...Party.AddressInput.fields,
        version,
      }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.remove-address", {
      path: "/parties/:id/remove-address",
      payload: actionPayload({ addressId: Party.PartyAddressId, version }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.add-contact-mechanism", {
      path: "/parties/:id/add-contact-mechanism",
      payload: actionPayload({ ...Party.ContactMechanismInput.fields, version }),
      idempotency: true,
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.update-contact-mechanism", {
      path: "/parties/:id/update-contact-mechanism",
      payload: actionPayload({
        contactMechanismId: Party.ContactMechanismId,
        ...Party.ContactMechanismInput.fields,
        version,
      }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.remove-contact-mechanism", {
      path: "/parties/:id/remove-contact-mechanism",
      payload: actionPayload({ contactMechanismId: Party.ContactMechanismId, version }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.relate", {
      path: "/parties/:id/relate",
      payload: actionPayload({ ...Party.RelationshipInput.fields, version }),
      success: PartyDocument,
      error: ruleErrors,
    }),
    Endpoint.action(PartyResource, "party.unrelate", {
      path: "/parties/:id/unrelate",
      payload: actionPayload({ kind: Party.RelationshipKind, partyId: Party.PartyId, version }),
      success: PartyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PartyResource, "party.link-account", {
      path: "/parties/:id/link-account",
      payload: actionPayload({ account: Party.Account, version }),
      success: PartyDocument,
      error: uniqueErrors,
    }),
    Endpoint.action(PartyResource, "party.unlink-account", {
      path: "/parties/:id/unlink-account",
      payload: actionPayload({ account: Party.Account, version }),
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
      payload: actionPayload({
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
      query: Schema.Struct(Internal.snapshotOptions),
      success: actionPayload(PartySnapshot.PartySnapshot.fields),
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
      payload: actionPayload({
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
      payload: actionPayload({
        ...Profile.SupplierInput.fields,
        version: Schema.optionalKey(Audit.Version),
      }),
      success: SupplierProfileDocument,
      error: commandErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** A handler for every endpoint of a group, with the services they need beside the request. */
type HandlersOf<Group extends HttpApiGroup.Constraint, R> = {
  readonly [
    Name in HttpApiGroup.Endpoints<Group>["identifier"]
  ]: HttpApiEndpoint.HandlerWithIdentifier<
    HttpApiGroup.Endpoints<Group>,
    Name,
    HttpApiEndpoint.MiddlewareError<
      HttpApiEndpoint.WithIdentifier<HttpApiGroup.Endpoints<Group>, Name>
    >,
    R
  >;
};

/** A page's resources as a collection document, with its links. */
const collectionOf = <A, R extends Parameters<typeof Handlers.collection>[0][number]>(
  page: Page.Page<A>,
  resourceOf: (item: A) => R,
  path: string,
  query: ReadonlyArray<JsonApiQuery.Pair>,
) =>
  Handlers.collection(Arr.map(page.items, resourceOf), {
    links: JsonApi.pageLinks(path, page, query),
  });

/** The account a list names, both halves of it or neither. */
const accountOf = ({
  accountType,
  accountId,
}: {
  readonly accountType?: string;
  readonly accountId?: string;
}): Effect.Effect<Pick<Internal.Holding, "account">, BizError.ValidationError> => {
  if (accountType !== undefined && accountId !== undefined) {
    return Effect.succeed({ account: { type: accountType, id: accountId } });
  }
  return accountType === undefined && accountId === undefined
    ? Effect.succeed({})
    : Effect.fail(
        BizError.invalid(
          [accountType === undefined ? "accountType" : "accountId"],
          "Give both accountType and accountId",
        ),
      );
};

const ProfileKey = Schema.Tuple([Tenancy.CompanyId, Party.PartyId]);

/** The company and the party a profile's id is made of. */
const keyOf = (id: Profile.ProfileId) =>
  Effect.mapError(BizError.decodeUnknown(ProfileKey)(id.split(".")), () =>
    BizError.invalid(["id"], "Not the id of a profile"),
  );

const partyDocument = Effect.map((party: Party.Party) => Handlers.data(partyOf(party)));

const customerDocument = Effect.map((profile: Profile.CustomerProfile) =>
  Handlers.data(customerProfileOf(profile)),
);

const supplierDocument = Effect.map((profile: Profile.SupplierProfile) =>
  Handlers.data(supplierProfileOf(profile)),
);

/**
 * The handlers of {@link PartyGroup}, over `Parties` and `Profiles`. The host
 * implements the group in its own API with them.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as PartiesHttpApi from "@thomasfosterau/effect-biz-party/HttpApi";
 *
 * // The host's API: its other groups, then the parties.
 * const HostApi = HttpApi.make("host").add(PartiesHttpApi.PartyGroup);
 *
 * // Give it the party services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const PartiesLive = HttpApiBuilder.group(HostApi, "parties", (handlers) =>
 *   handlers.handleAll(PartiesHttpApi.partyHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/parties/{id}/merge"]?.post?.operationId); // "parties.party.merge"
 * ```
 */
export const partyHandlers: HandlersOf<
  typeof PartyGroup,
  Parties.Parties | Profiles.Profiles | Api.CallerServices
> = {
  "party.create": ({ payload }) =>
    Internal.withParties((parties) => parties.create(payload.data.attributes)).pipe(partyDocument),
  "party.add-contact": ({ payload }) =>
    Effect.map(
      Internal.withParties((parties) => parties.addContact(payload.meta)),
      ({ organisation, person }) =>
        Handlers.collection([partyOf(organisation), partyOf(person)], {
          meta: { organisationId: organisation.id, personId: person.id },
        }),
    ),
  "party.get": ({ params }) =>
    Internal.withParties((parties) => parties.get(params.id)).pipe(partyDocument),
  "party.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListParties, query);
      const page = yield* Internal.findParties({
        ...request,
        holding: {
          ...Struct.pick(query, ["kind", "role", "tag", "relatedTo", "mergedInto"]),
          ...(yield* accountOf(query)),
        },
      });
      return collectionOf(
        page,
        partyOf,
        "/parties",
        JsonApiQuery.canonicalPairs(partiesQuery)(query),
      );
    }),
  "party.search": ({ payload }) =>
    Effect.map(Internal.findParties(payload.meta), ({ items, nextCursor }) =>
      Handlers.collection(Arr.map(items, partyOf), { meta: { nextCursor } }),
    ),
  "party.find-duplicates": ({ payload }) =>
    Effect.map(
      Internal.withParties((parties) => parties.findDuplicates(payload.meta)),
      (found) => {
        const candidates = Arr.map(found, ({ party, score, reasons }) => ({
          partyId: party.id,
          score,
          reasons,
        }));
        return Handlers.collection(
          Arr.map(found, ({ party }) => partyOf(party)),
          { meta: { candidates } },
        );
      },
    ),
  "party.update": ({ params, payload: { data } }) =>
    data.id === params.id
      ? Internal.withParties((parties) =>
          parties.update(params.id, data.attributes, data.meta.version),
        ).pipe(partyDocument)
      : Effect.fail(BizError.invalid(["id"], "Not the id of the party at this address")),
  "party.add-role": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) => parties.addRole(params.id, meta.role, meta.version)).pipe(
      partyDocument,
    ),
  "party.remove-role": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) => parties.removeRole(params.id, meta.role, meta.version)).pipe(
      partyDocument,
    ),
  "party.add-address": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.addAddress(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(partyDocument),
  "party.update-address": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.updateAddress(
        params.id,
        meta.addressId,
        Struct.omit(meta, ["addressId", "version"]),
        meta.version,
      ),
    ).pipe(partyDocument),
  "party.remove-address": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.removeAddress(params.id, meta.addressId, meta.version),
    ).pipe(partyDocument),
  "party.add-contact-mechanism": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.addContactMechanism(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(partyDocument),
  "party.update-contact-mechanism": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.updateContactMechanism(
        params.id,
        meta.contactMechanismId,
        Struct.omit(meta, ["contactMechanismId", "version"]),
        meta.version,
      ),
    ).pipe(partyDocument),
  "party.remove-contact-mechanism": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.removeContactMechanism(params.id, meta.contactMechanismId, meta.version),
    ).pipe(partyDocument),
  "party.relate": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.relate(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(partyDocument),
  "party.unrelate": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.unrelate(params.id, meta.kind, meta.partyId, meta.version),
    ).pipe(partyDocument),
  "party.link-account": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.linkAccount(params.id, meta.account, meta.version),
    ).pipe(partyDocument),
  "party.unlink-account": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.unlinkAccount(params.id, meta.account, meta.version),
    ).pipe(partyDocument),
  "party.archive": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) => parties.archive(params.id, meta.version)).pipe(partyDocument),
  "party.restore": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) => parties.restore(params.id, meta.version)).pipe(partyDocument),
  "party.merge": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.merge(params.id, meta.mergedIds, meta.choices, meta.version),
    ).pipe(partyDocument),
  "party.snapshot": ({ params, query }) =>
    Effect.map(
      Internal.withParties((parties) => parties.snapshot(params.id, query)),
      (snapshot) => ({ meta: Struct.omit(snapshot, []) }),
    ),
  "customer-profile.get": ({ params }) =>
    Effect.flatMap(keyOf(params.id), (key) =>
      Internal.withProfiles((profiles) => profiles.getCustomerProfile(...key)),
    ).pipe(customerDocument),
  "customer-profile.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListCustomerProfiles, query);
      const page = yield* Internal.withProfiles((profiles) =>
        profiles.findCustomerProfiles(request.query, request.page),
      );
      return collectionOf(
        page,
        customerProfileOf,
        "/customer-profiles",
        JsonApiQuery.canonicalPairs(customerProfilesQuery)(query),
      );
    }),
  "customer-profile.set": ({ params, payload: { meta } }) =>
    Effect.flatMap(keyOf(params.id), (key) =>
      Internal.withProfiles((profiles) =>
        profiles.setCustomerProfile(...key, Struct.omit(meta, ["version"]), meta.version),
      ),
    ).pipe(customerDocument),
  "customer-profile.place-on-credit-hold": ({ params, payload: { meta } }) =>
    Effect.flatMap(keyOf(params.id), (key) =>
      Internal.withProfiles((profiles) => profiles.placeOnCreditHold(...key, meta.version)),
    ).pipe(customerDocument),
  "customer-profile.release-credit-hold": ({ params, payload: { meta } }) =>
    Effect.flatMap(keyOf(params.id), (key) =>
      Internal.withProfiles((profiles) => profiles.releaseCreditHold(...key, meta.version)),
    ).pipe(customerDocument),
  "supplier-profile.get": ({ params }) =>
    Effect.flatMap(keyOf(params.id), (key) =>
      Internal.withProfiles((profiles) => profiles.getSupplierProfile(...key)),
    ).pipe(supplierDocument),
  "supplier-profile.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListSupplierProfiles, query);
      const page = yield* Internal.withProfiles((profiles) =>
        profiles.findSupplierProfiles(request.query, request.page),
      );
      return collectionOf(
        page,
        supplierProfileOf,
        "/supplier-profiles",
        JsonApiQuery.canonicalPairs(supplierProfilesQuery)(query),
      );
    }),
  "supplier-profile.set": ({ params, payload: { meta } }) =>
    Effect.flatMap(keyOf(params.id), (key) =>
      Internal.withProfiles((profiles) =>
        profiles.setSupplierProfile(...key, Struct.omit(meta, ["version"]), meta.version),
      ),
    ).pipe(supplierDocument),
};
