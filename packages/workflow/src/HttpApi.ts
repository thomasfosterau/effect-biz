/**
 * The approvals' services over JSON:API: the policies, answering requests, and
 * delegating. `Approvals.request` is not served: the module that owns a
 * document submits it.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the package does.
 *
 * See {@link approvalHandlers} for an example.
 *
 * @module
 */

import * as Api from "@thomasfosterau/effect-biz/Api";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import type * as Page from "@thomasfosterau/effect-biz/Page";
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
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Account from "./Account.js";
import type * as ApprovalPolicies from "./ApprovalPolicies.js";
import * as ApprovalPolicy from "./ApprovalPolicy.js";
import * as ApprovalRequest from "./ApprovalRequest.js";
import type * as Approvals from "./Approvals.js";
import * as Delegation from "./Delegation.js";
import type * as Delegations from "./Delegations.js";
import * as Internal from "./internal/api.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields: policyFields } = ApprovalPolicy.Policy;

const PolicyResource = Resource.make("approval-policies", {
  id: ApprovalPolicy.PolicyId,
  attributes: {
    ...Struct.omit(policyFields, ["id", "audit"]),
    companyId: policyFields.companyId.pipe(equality),
    documentType: policyFields.documentType.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const policyOf = (policy: ApprovalPolicy.Policy) => ({
  type: "approval-policies" as const,
  id: policy.id,
  attributes: Struct.omit(policy, ["id", "audit"]),
  meta: JsonApi.metaOf(policy),
});

const { fields: requestFields } = ApprovalRequest.Request;

const RequestResource = Resource.make("approval-requests", {
  id: ApprovalRequest.RequestId,
  attributes: {
    ...Struct.omit(requestFields, ["id", "audit"]),
    companyId: requestFields.companyId.pipe(equality),
    status: ApprovalRequest.Status.pipe(equality),
    requestedAt: Schema.DateTimeUtcFromString.pipe(range),
  },
  meta: JsonApi.Meta,
});

const requestOf = (request: ApprovalRequest.Request) => ({
  type: "approval-requests" as const,
  id: request.id,
  attributes: Struct.omit(request, ["id", "audit"]),
  meta: JsonApi.metaOf(request),
});

const DelegationResource = Resource.make("approval-delegations", {
  id: Delegation.DelegationId,
  attributes: {
    ...Struct.omit(Delegation.Delegation.fields, ["id", "audit"]),
    startsAt: Schema.DateTimeUtcFromString.pipe(range),
  },
  meta: JsonApi.Meta,
});

const delegationOf = (delegation: Delegation.Delegation) => ({
  type: "approval-delegations" as const,
  id: delegation.id,
  attributes: Struct.omit(delegation, ["id", "audit"]),
  meta: JsonApi.metaOf(delegation),
});

/**
 * What an action answers with, named so that the OpenAPI document describes it
 * once. An endpoint serves a list of responses as they are given, and would
 * annotate a single one, which gives each endpoint a copy.
 */
const responseOf = <Document extends Schema.Top>(identifier: string, document: Document) =>
  [MediaType.asJsonApi(document.annotate({ identifier }), 200)] as const;

const PolicyDocument = responseOf("ApprovalPolicyDocument", PolicyResource.document());
const RequestDocument = responseOf("ApprovalRequestDocument", RequestResource.document());
const DelegationDocument = responseOf("ApprovalDelegationDocument", DelegationResource.document());

/** An action's payload: its input, in the document's `meta`. */
const actionPayload = <Fields extends Schema.Struct.Fields>(input: Fields) =>
  Schema.Struct({ meta: Schema.Struct(input) });

/** The payload that creates a resource, with a command's input as its attributes. */
const createPayload = <const Type extends string, Input extends Schema.Top>(
  type: Type,
  attributes: Input,
) => Schema.Struct({ data: Schema.Struct({ type: Schema.Literal(type), attributes }) });

/** The payload that updates a resource, with the version it was read at. */
const updatePayload = <const Type extends string, Id extends Schema.Top, Input extends Schema.Top>(
  type: Type,
  id: Id,
  attributes: Input,
) =>
  Schema.Struct({
    data: Schema.Struct({
      type: Schema.Literal(type),
      id,
      attributes,
      meta: JsonApi.VersionPayload.fields.meta,
    }),
  });

const { version } = JsonApi.VersionPayload.fields.meta.fields;

const { archivedState } = JsonApi.listParameters;

const policiesQuery = JsonApiQuery.schema(PolicyResource, {
  filter: true,
  page: JsonApi.page,
  parameters: { archivedState },
});

const requestsQuery = JsonApiQuery.schema(RequestResource, {
  filter: true,
  sort: ["requestedAt"],
  page: JsonApi.page,
  parameters: {
    documentKind: Schema.optionalKey(EntityRef.fields.entityKind),
    documentId: Schema.optionalKey(EntityRef.fields.entityId),
    requestedByType: Schema.optionalKey(Account.Account.fields.type),
    requestedById: Schema.optionalKey(Account.Account.fields.id),
  },
});

const pendingQuery = JsonApiQuery.schema(RequestResource, { page: JsonApi.page });

const delegationsQuery = JsonApiQuery.schema(DelegationResource, {
  filter: true,
  sort: ["startsAt"],
  page: JsonApi.page,
  parameters: {
    fromType: Schema.optionalKey(Account.Account.fields.type),
    fromId: Schema.optionalKey(Account.Account.fields.id),
    toType: Schema.optionalKey(Account.Account.fields.type),
    toId: Schema.optionalKey(Account.Account.fields.id),
    activeAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  },
});

/** What entering something new is refused with. */
const createErrors = [JsonApi.ValidationError, JsonApi.ConcurrencyConflict] as const;

/** What a command on something stored is refused with. */
const commandErrors = [
  JsonApi.NotFound,
  ...createErrors,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

const readErrors = [JsonApi.NotFound, JsonApi.ValidationError] as const;

/** What a list is refused with. */
const listErrors = [JsonApi.NotFound, JsonApi.InvalidQuery] as const;

/** Every command and query of `ApprovalPolicies`, `Approvals` and `Delegations`, but `Approvals.request`. */
export const ApprovalGroup = Group.make("approvals")
  .add(
    Endpoint.create(PolicyResource, {
      identifier: "policy.create",
      payload: createPayload("approval-policies", ApprovalPolicy.CreateInput),
      idempotency: true,
      error: [...createErrors, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.get(PolicyResource, { identifier: "policy.get", error: readErrors }),
    Endpoint.list(PolicyResource, {
      identifier: "policy.list",
      query: policiesQuery,
      error: listErrors,
    }),
    Endpoint.update(PolicyResource, {
      identifier: "policy.update",
      payload: updatePayload(
        "approval-policies",
        ApprovalPolicy.PolicyId,
        ApprovalPolicy.UpdateInput,
      ),
      error: commandErrors,
    }),
    Endpoint.action(PolicyResource, "policy.archive", {
      path: "/approval-policies/:id/archive",
      payload: JsonApi.VersionPayload,
      success: PolicyDocument,
      error: commandErrors,
    }),
    Endpoint.action(PolicyResource, "policy.restore", {
      path: "/approval-policies/:id/restore",
      payload: JsonApi.VersionPayload,
      success: PolicyDocument,
      error: commandErrors,
    }),
    Endpoint.list(RequestResource, {
      identifier: "request.pending",
      path: "/approval-requests/pending",
      query: pendingQuery,
      error: listErrors,
    }),
    Endpoint.get(RequestResource, { identifier: "request.get", error: readErrors }),
    Endpoint.list(RequestResource, {
      identifier: "request.list",
      query: requestsQuery,
      error: listErrors,
    }),
    Endpoint.action(RequestResource, "request.approve", {
      path: "/approval-requests/:id/approve",
      payload: actionPayload({ ...ApprovalRequest.ApproveInput.fields, version }),
      success: RequestDocument,
      error: commandErrors,
    }),
    Endpoint.action(RequestResource, "request.reject", {
      path: "/approval-requests/:id/reject",
      payload: actionPayload({ ...ApprovalRequest.RejectInput.fields, version }),
      success: RequestDocument,
      error: commandErrors,
    }),
    Endpoint.action(RequestResource, "request.withdraw", {
      path: "/approval-requests/:id/withdraw",
      payload: JsonApi.VersionPayload,
      success: RequestDocument,
      error: commandErrors,
    }),
    Endpoint.action(RequestResource, "request.reassign", {
      path: "/approval-requests/:id/reassign",
      payload: actionPayload({ ...ApprovalRequest.ReassignInput.fields, version }),
      success: RequestDocument,
      error: commandErrors,
    }),
    Endpoint.create(DelegationResource, {
      identifier: "delegation.create",
      payload: createPayload("approval-delegations", Delegation.CreateInput),
      idempotency: true,
      error: createErrors,
    }),
    Endpoint.list(DelegationResource, {
      identifier: "delegation.list",
      query: delegationsQuery,
      error: listErrors,
    }),
    Endpoint.action(DelegationResource, "delegation.end", {
      path: "/approval-delegations/:id/end",
      payload: JsonApi.VersionPayload,
      success: DelegationDocument,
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

/** The page a list asks for. */
const pageOf = ({
  page: { size, cursor } = {},
}: {
  readonly page?: { readonly cursor?: Page.Cursor; readonly size?: number };
}): Internal.PageRequest => ({
  ...(size !== undefined && { limit: size }),
  ...(cursor !== undefined && { cursor }),
});

/** What two parameters that mean something only together name, or a refusal of the one missing. */
const both = <First extends string, Second extends string>(
  query: { readonly [K in First | Second]?: string },
  [first, second]: readonly [type: First, id: Second],
): Effect.Effect<Option.Option<Account.Account>, BizError.ValidationError> =>
  Option.match(Option.fromUndefinedOr(query[first]), {
    onNone: () =>
      query[second] === undefined
        ? Effect.succeedNone
        : Effect.fail(BizError.invalid([first], `Give ${first} with ${second}`)),
    onSome: (type) =>
      Option.match(Option.fromUndefinedOr(query[second]), {
        onNone: () => Effect.fail(BizError.invalid([second], `Give ${second} with ${first}`)),
        onSome: (id) => Effect.succeedSome({ type, id }),
      }),
  });

/** Runs an update, unless its document is of another resource than its address. */
const updateOf = <Id extends string, A, E, R>(
  params: { readonly id: Id },
  data: { readonly id: Id },
  update: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | BizError.ValidationError, R> =>
  data.id === params.id
    ? update
    : Effect.fail(BizError.invalid(["id"], "Not the id of the resource at this address"));

const policyDocument = Effect.map((policy: ApprovalPolicy.Policy) =>
  Handlers.data(policyOf(policy)),
);
const requestDocument = Effect.map((request: ApprovalRequest.Request) =>
  Handlers.data(requestOf(request)),
);
const delegationDocument = Effect.map((delegation: Delegation.Delegation) =>
  Handlers.data(delegationOf(delegation)),
);

/**
 * The handlers of {@link ApprovalGroup}, for the host's own API.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as ApprovalHttpApi from "@thomasfosterau/effect-biz-workflow/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(ApprovalHttpApi.ApprovalGroup);
 *
 * // Give it the three services, `JsonApi.layer`, and an `Api.RequestContext`
 * // of your own that names the caller's principal.
 * export const ApprovalsLive = HttpApiBuilder.group(HostApi, "approvals", (handlers) =>
 *   handlers.handleAll(ApprovalHttpApi.approvalHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/approval-requests/{id}/approve"]?.post?.operationId); // "approvals.request.approve"
 * ```
 */
export const approvalHandlers: HandlersOf<
  typeof ApprovalGroup,
  | ApprovalPolicies.ApprovalPolicies
  | Approvals.Approvals
  | Delegations.Delegations
  | Api.CallerServices
> = {
  "policy.create": ({ payload }) =>
    Internal.withPolicies((policies) => policies.create(payload.data.attributes)).pipe(
      policyDocument,
    ),
  "policy.get": ({ params }) =>
    Internal.withPolicies((policies) => policies.get(params.id)).pipe(policyDocument),
  "policy.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListPolicies, query);
      const page = yield* Internal.withPolicies((policies) =>
        policies.find(request.query, request.page),
      );
      return collectionOf(
        page,
        policyOf,
        "/approval-policies",
        JsonApiQuery.canonicalPairs(policiesQuery)(query),
      );
    }),
  "policy.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withPolicies((policies) =>
        policies.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(policyDocument),
  "policy.archive": ({ params, payload: { meta } }) =>
    Internal.withPolicies((policies) => policies.archive(params.id, meta.version)).pipe(
      policyDocument,
    ),
  "policy.restore": ({ params, payload: { meta } }) =>
    Internal.withPolicies((policies) => policies.restore(params.id, meta.version)).pipe(
      policyDocument,
    ),
  "request.pending": ({ query }) =>
    Effect.map(
      Internal.withApprovals((approvals) => approvals.pending(pageOf(query))),
      (page) =>
        collectionOf(
          page,
          requestOf,
          "/approval-requests/pending",
          JsonApiQuery.canonicalPairs(pendingQuery)(query),
        ),
    ),
  "request.get": ({ params }) =>
    Internal.withApprovals((approvals) => approvals.get(params.id)).pipe(requestDocument),
  "request.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListRequests, query);
      const document = yield* both(query, ["documentKind", "documentId"]);
      const requestedBy = yield* both(query, ["requestedByType", "requestedById"]);
      const page = yield* Internal.findRequests({
        ...request,
        holding: {
          ...(Option.isSome(document) && {
            document: { entityKind: document.value.type, entityId: document.value.id },
          }),
          ...(Option.isSome(requestedBy) && { requestedBy: requestedBy.value }),
        },
      });
      return collectionOf(
        page,
        requestOf,
        "/approval-requests",
        JsonApiQuery.canonicalPairs(requestsQuery)(query),
      );
    }),
  "request.approve": ({ params, payload }) => {
    const { version: read, ...input } = payload.meta;
    return Internal.withApprovals((approvals) => approvals.approve(params.id, input, read)).pipe(
      requestDocument,
    );
  },
  "request.reject": ({ params, payload }) => {
    const { version: read, ...input } = payload.meta;
    return Internal.withApprovals((approvals) => approvals.reject(params.id, input, read)).pipe(
      requestDocument,
    );
  },
  "request.withdraw": ({ params, payload: { meta } }) =>
    Internal.withApprovals((approvals) => approvals.withdraw(params.id, meta.version)).pipe(
      requestDocument,
    ),
  "request.reassign": ({ params, payload }) => {
    const { version: read, ...input } = payload.meta;
    return Internal.withApprovals((approvals) => approvals.reassign(params.id, input, read)).pipe(
      requestDocument,
    );
  },
  "delegation.create": ({ payload }) =>
    Internal.withDelegations((delegations) => delegations.create(payload.data.attributes)).pipe(
      delegationDocument,
    ),
  "delegation.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListDelegations, query);
      const from = yield* both(query, ["fromType", "fromId"]);
      const to = yield* both(query, ["toType", "toId"]);
      const page = yield* Internal.findDelegations({
        ...request,
        holding: {
          ...(Option.isSome(from) && { from: from.value }),
          ...(Option.isSome(to) && { to: to.value }),
          ...(query.activeAt !== undefined && { activeAt: query.activeAt }),
        },
      });
      return collectionOf(
        page,
        delegationOf,
        "/approval-delegations",
        JsonApiQuery.canonicalPairs(delegationsQuery)(query),
      );
    }),
  "delegation.end": ({ params, payload: { meta } }) =>
    Internal.withDelegations((delegations) => delegations.end(params.id, meta.version)).pipe(
      delegationDocument,
    ),
};
