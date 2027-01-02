/**
 * The JSON:API v1.1 conventions of every module's HTTP surface, over
 * `@thomasfosterau/effect-jsonapi` (an optional peer that only this subpath
 * of the package imports).
 *
 * A handler fails with the same `BizError` its service raised: the schemas
 * here ({@link NotFound}, {@link AlreadyExists}, …) are those errors,
 * encoded as JSON:API error documents with `BizError.httpStatus`'s status, and
 * decoded back into them by a typed client. {@link page},
 * {@link listParameters} and {@link toListRequest} turn a list's query
 * parameters into the request its RPC takes, and {@link HttpContext} gives a
 * handler its tenant, company and actor.
 *
 * A module has one group, named after it, whose endpoints are named
 * `entity.command`, so its OpenAPI tag is the module and each operation id is
 * `module.entity.command`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as ApiError from "@thomasfosterau/effect-jsonapi/ApiError";
import * as Document from "@thomasfosterau/effect-jsonapi/Document";
import type * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as Idempotency from "@thomasfosterau/effect-jsonapi/Idempotency";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiMiddleware from "@thomasfosterau/effect-jsonapi/Middleware";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import type * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaParser from "effect/SchemaParser";
import * as Struct from "effect/Struct";
import * as Actor from "./Actor.js";
import * as Api from "./Api.js";
import * as Audit from "./Audit.js";
import * as BizError from "./BizError.js";
import * as Page from "./Page.js";
import * as Tenancy from "./Tenancy.js";

type ErrorObject = Document.ErrorObject;
type ErrorSource = NonNullable<ErrorObject["source"]>;

/** An error whose wire form is a JSON:API error document. */
export type ErrorSchema<E> = Schema.Codec<E, typeof ApiError.WireDocument.Encoded>;

/** `NotFound` is `not_found`: the `code` of each error object, from the error's tag. */
const codeOf = (tag: string): string => tag.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

/** An error document whose every object has this status and code, so that a union of them is discriminated. */
const documentOf = (identifier: string, status: number, code: string) =>
  Document.ErrorDocument(
    Schema.Struct({
      ...Document.ErrorObject.fields,
      status: Schema.Literals([`${status}`]),
      code: Schema.Literals([code]),
    }),
  ).annotate({ identifier });

/** What {@link documented} declares of an error. */
interface Documented<E> {
  readonly tag: string;
  /** Names the document's schema in OpenAPI; the tag by default. */
  readonly identifier?: string;
  readonly status: number;
  readonly title: string;
  /** The error objects that differ from the one default object, for an error that has several. */
  readonly objects?: (error: E) => ReadonlyArray<Pick<ErrorObject, "detail" | "source" | "meta">>;
  /** The error's encoded fields, from the objects' `meta`; the first one's by default. */
  readonly fields?: (
    metas: ReadonlyArray<Record.ReadonlyRecord<string, unknown>>,
  ) => Record.ReadonlyRecord<string, unknown>;
}

/**
 * An error class as an endpoint's `error`: a document with one object that
 * carries the error's message as `detail` and its fields as `meta`.
 */
const documented = <E extends { readonly message: string }>(
  error: Schema.Codec<E, { readonly _tag: string }>,
  { tag, identifier = tag, status, title, objects, fields }: Documented<E>,
): ErrorSchema<E> => {
  const code = codeOf(tag);
  const encodeFields = Schema.encodeSync(error);
  const defaultObjects = (value: E) => {
    const { _tag, ...meta } = encodeFields(value);
    return [
      Record.isEmptyRecord(meta) ? { detail: value.message } : { detail: value.message, meta },
    ];
  };
  const decodeError = SchemaParser.decodeUnknownEffect(error);
  return documentOf(`${identifier}Document`, status, code).pipe(
    Schema.decodeTo(Schema.toType(error), {
      decode: SchemaGetter.transformEffect((document) => {
        const metas = Array.map(document.errors, ({ meta }) => meta ?? {});
        return decodeError({ ...(fields?.(metas) ?? metas[0]), _tag: tag });
      }),
      encode: SchemaGetter.transform((value) => ({
        errors: Array.map((objects ?? defaultObjects)(value), (object) => ({
          status: `${status}`,
          code,
          title,
          ...object,
        })),
      })),
    }),
    MediaType.asJsonApi({ status }),
  );
};

/** `BizError.NotFound` as a 404 document. */
export const NotFound = documented(BizError.NotFound, {
  tag: "NotFound",
  status: 404,
  title: "Not found",
});

/** The error {@link NotFound} encodes: `BizError.NotFound`. */
export type NotFound = typeof NotFound.Type;

/** `BizError.AlreadyExists` as a 409 document. */
export const AlreadyExists = documented(BizError.AlreadyExists, {
  tag: "AlreadyExists",
  status: 409,
  title: "Already exists",
});

/** The error {@link AlreadyExists} encodes: `BizError.AlreadyExists`. */
export type AlreadyExists = typeof AlreadyExists.Type;

/** `BizError.ConcurrencyConflict` as a 409 document. */
export const ConcurrencyConflict = documented(BizError.ConcurrencyConflict, {
  tag: "ConcurrencyConflict",
  status: 409,
  title: "Changed by another request",
});

/** The error {@link ConcurrencyConflict} encodes: `BizError.ConcurrencyConflict`. */
export type ConcurrencyConflict = typeof ConcurrencyConflict.Type;

/** `BizError.InvalidTransition` as a 409 document. */
export const InvalidTransition = documented(BizError.InvalidTransition, {
  tag: "InvalidTransition",
  status: 409,
  title: "Not allowed in the current state",
});

/** The error {@link InvalidTransition} encodes: `BizError.InvalidTransition`. */
export type InvalidTransition = typeof InvalidTransition.Type;

/** `BizError.Forbidden` as a 403 document, without its `trace` (as `Api.Forbidden`). */
export const Forbidden = documented(Api.Forbidden, {
  tag: "Forbidden",
  status: 403,
  title: "Forbidden",
});

/** The error {@link Forbidden} encodes: `BizError.Forbidden`. */
export type Forbidden = typeof Forbidden.Type;

/** `BizError.BusinessRuleViolation` as a 422 document; the rule's own code is `meta.code`. */
export const BusinessRuleViolation = documented(BizError.BusinessRuleViolation, {
  tag: "BusinessRuleViolation",
  status: 422,
  title: "Business rule violated",
});

/** The error {@link BusinessRuleViolation} encodes: `BizError.BusinessRuleViolation`. */
export type BusinessRuleViolation = typeof BusinessRuleViolation.Type;

/** `BizError.Unavailable` as a 503 document. */
export const Unavailable = documented(BizError.Unavailable, {
  tag: "Unavailable",
  status: 503,
  title: "Temporarily unavailable",
});

/** The error {@link Unavailable} encodes: `BizError.Unavailable`. */
export type Unavailable = typeof Unavailable.Type;

/** `BizError.Unsupported` as a 501 document. */
export const Unsupported = documented(BizError.Unsupported, {
  tag: "Unsupported",
  status: 501,
  title: "Not supported",
});

/** The error {@link Unsupported} encodes: `BizError.Unsupported`. */
export type Unsupported = typeof Unsupported.Type;

/** `Api.Unauthenticated` as a 401 document. */
export const Unauthenticated = documented(Api.Unauthenticated, {
  tag: "Unauthenticated",
  status: 401,
  title: "Authentication required",
});

/** The error {@link Unauthenticated} encodes: `Api.Unauthenticated`. */
export type Unauthenticated = typeof Unauthenticated.Type;

type Path = BizError.Issue["path"];

/** A `BizError.ValidationError` as one error object per issue, each naming its source. */
const validation = (
  identifier: string,
  status: number,
  title: string,
  sourceOf: (path: Path) => ErrorSource,
): ErrorSchema<BizError.ValidationError> =>
  documented(BizError.ValidationError, {
    tag: "ValidationError",
    identifier,
    status,
    title,
    objects: ({ issues }) =>
      Array.map(issues, ({ path, message }) => ({
        detail: message,
        source: sourceOf(path),
        meta: { path, message },
      })),
    fields: (issues) => ({ issues }),
  });

/**
 * `BizError.ValidationError` as a 422 document with one error object per
 * issue, whose `source.pointer` is the attribute at the issue's path.
 */
export const ValidationError = validation("ValidationError", 422, "Invalid input", (path) => ({
  pointer: Array.isReadonlyArrayNonEmpty(path)
    ? `/data/attributes/${Array.map(path, (segment) => Document.pointer.escape(`${segment}`)).join("/")}`
    : "/data",
}));

/** The error {@link ValidationError} encodes: `BizError.ValidationError`. */
export type ValidationError = typeof ValidationError.Type;

/** The query parameter a path of an `Api.listRequest` or a `Page.Request` came from. */
const parameterOf = ([head, field, bound]: Path): string =>
  Match.value(head).pipe(
    Match.when("cursor", () => "page[cursor]"),
    Match.when("limit", () => "page[size]"),
    Match.when("search", () => "searchText"),
    Match.when("archived", () => "archivedState"),
    Match.whenOr("eq", "in", () => `filter[${field}]`),
    Match.when("range", () =>
      Predicate.isUndefined(bound) ? `filter[${field}]` : `filter[${field}][${bound}]`,
    ),
    Match.orElse((name) => `${name ?? "filter"}`),
  );

/**
 * `BizError.ValidationError` as a list raises it: a 400 document (what
 * JSON:API answers a bad query parameter with) with one error object per
 * issue, whose `source.parameter` is the parameter at fault.
 */
export const InvalidQuery = validation("InvalidQuery", 400, "Invalid query", (path) => ({
  parameter: parameterOf(path),
}));

/** The error {@link InvalidQuery} encodes: `BizError.ValidationError`. */
export type InvalidQuery = typeof InvalidQuery.Type;

/**
 * The HTTP middleware that provides a request's tenant, company and actor to
 * its handler: `Api.RpcContext`'s counterpart. Add it to a module's group
 * last, so it covers every endpoint and runs before
 * {@link layerIdempotency}'s.
 */
export class HttpContext extends HttpApiMiddleware.Service<
  HttpContext,
  { provides: Api.CallerServices }
>()("@effect-biz/JsonApi/HttpContext", {
  error: [Unauthenticated, Forbidden, Unavailable],
}) {}

/** {@link HttpContext} over the host's `Api.RequestContext`. */
export const layerContext: Layer.Layer<HttpContext, never, Api.RequestContext> =
  /* @__PURE__ */ Layer.effect(
    HttpContext,
    /* @__PURE__ */ Api.RequestContext.useSync(
      ({ resolve }) =>
        (effect) =>
          HttpServerRequest.use(({ headers }) => resolve(headers)).pipe(
            Effect.flatMap((caller) => Api.withCaller(caller)(effect)),
          ),
    ),
  );

/**
 * Every middleware a module's group needs: {@link HttpContext}, and
 * effect-jsonapi's content negotiation, 400 documents and `Location` header.
 * A group with an idempotent endpoint also needs {@link layerIdempotency}.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Schema } from "effect";
 * import { HttpApi, HttpApiBuilder } from "effect/http-api";
 * import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
 * import * as Group from "@thomasfosterau/effect-jsonapi/Group";
 * import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
 * import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Testing from "@thomasfosterau/effect-biz/Testing";
 *
 * const ActorResource = Resource.make("actors", {
 *   id: Schema.String,
 *   attributes: { displayName: Schema.String },
 * });
 *
 * const DemoApi = Group.make("demo")
 *   .add(Endpoint.get(ActorResource, { identifier: "actor.get", error: JsonApi.NotFound }))
 *   .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
 *   .middleware(JsonApi.HttpContext);
 *
 * const HostApi = HttpApi.make("host").add(DemoApi);
 *
 * const DemoApiLive = HttpApiBuilder.group(HostApi, "demo", (handlers) =>
 *   handlers.handle("actor.get", () =>
 *     Effect.map(Actor.current, ({ id, displayName }) =>
 *       Handlers.data({ type: "actors" as const, id, attributes: { displayName } }),
 *     ),
 *   ),
 * );
 *
 * const caller = Api.layerCaller({
 *   tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *   companyId: Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
 *   actor: Actor.system("scheduler"),
 * });
 *
 * const program = Effect.gen(function* () {
 *   const client = yield* Testing.httpClient(HostApi, ["demo"]);
 *   const { data } = yield* client.demo["actor.get"]({ params: { id: "me" }, query: {} });
 *   return data.id;
 * });
 *
 * const layer = DemoApiLive.pipe(
 *   Layer.provideMerge(JsonApi.layer),
 *   Layer.provide(caller),
 * );
 * console.log(await Effect.runPromise(program.pipe(Effect.provide(layer), Effect.scoped))); // "scheduler"
 * ```
 */
export const layer = /* @__PURE__ */ Layer.merge(layerContext, JsonApiMiddleware.layer);

/**
 * `Idempotency-Key` support for the endpoints declared with `idempotency`,
 * over the host's store. A key belongs to the tenant, company and actor that
 * sent it: the same key from another caller, or from the same one acting for
 * another tenant, never replays the first one's response.
 */
export const layerIdempotency = (store: Idempotency.Store): Layer.Layer<Idempotency.Middleware> =>
  Idempotency.layer(store, {
    scope: () =>
      Effect.all(
        [
          Effect.serviceOption(Tenancy.TenantContext),
          Effect.serviceOption(Tenancy.CompanyContext),
          Effect.serviceOption(Actor.CurrentActor),
        ],
        { concurrency: 1 },
      ).pipe(
        Effect.map(([tenant, company, actor]) => Option.all({ tenant, company, actor })),
        Effect.flatMap(
          Option.match({
            onNone: () =>
              Effect.die("An idempotent endpoint's group must add JsonApi.HttpContext last"),
            onSome: ({ tenant, company, actor }) =>
              Effect.succeed(
                encodeScope([tenant.tenantId, company.companyId, actor.kind, actor.id]),
              ),
          }),
        ),
      ),
  });

/** An unambiguous scope: an actor's id is the host's, and may hold any separator. */
const encodeScope = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

/** An entity's audit fields as its resource's `meta`. */
export const Meta = Schema.Struct(Audit.AuditFields.fields);

/** An entity's audit fields, as its resource's `meta`. */
export type Meta = typeof Meta.Type;

/** An entity's {@link Meta}, for its resource. */
export const metaOf = ({ audit }: Audit.Audited): Meta =>
  Struct.pick(audit, ["createdAt", "createdBy", "updatedAt", "updatedBy", "version", "archivedAt"]);

/** The payload of an action that changes an entity: the version it was read at, from its `meta`. */
export const VersionPayload = Schema.Struct({ meta: Schema.Struct({ version: Audit.Version }) });

/** The payload of an action that changes an entity. */
export type VersionPayload = typeof VersionPayload.Type;

/**
 * A resource's update payload with the version the entity was read at, in
 * the resource object's `meta`, where the read returned it: `{ "data": {
 * "type": "customers", "id": "…", "attributes": { … }, "meta": { "version": 3
 * } } }`. Give it as the endpoint's `payload`: `Endpoint.update(Customer, {
 * payload: JsonApi.updatePayload(Customer) })`, whose handler reads
 * `payload.data.meta.version`. An update without a version is refused.
 */
export const updatePayload = <Data extends Schema.Struct.Fields>(resource: {
  readonly updatePayload: Schema.Struct<{ readonly data: Schema.Struct<Data> }>;
}) =>
  Schema.Struct({
    data: Schema.Struct({
      ...resource.updatePayload.fields.data.fields,
      /** The version it was read at. */
      meta: VersionPayload.fields.meta,
    }),
  });

/** The payload of an action: its input, in the document's `meta`. */
export const actionPayload = <Fields extends Schema.Struct.Fields>(input: Fields) =>
  Schema.Struct({ meta: Schema.Struct(input) });

/** The payload that creates a resource, with a command's input as its attributes. */
export const createPayload = <const Type extends string, Input extends Schema.Top>(
  type: Type,
  attributes: Input,
) => Schema.Struct({ data: Schema.Struct({ type: Schema.Literal(type), attributes }) });

/** A list endpoint's `page`: `page[cursor]` and `page[size]`, which core caps at `Page.maxLimit`. */
export const page = {
  /** The previous page's cursor. */
  cursor: Schema.optionalKey(Page.Cursor),
  /** The page size. */
  size: Schema.optionalKey(
    Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)),
  ),
};

/**
 * The parameters a list has beside JSON:API's own families, for
 * effect-jsonapi's `Query.extend`: `searchText` and `archivedState`.
 */
export const listParameters = {
  /** A text search over the entity's searchable fields. */
  searchText: Schema.optionalKey(Schema.String),
  /** Which archived entities to list; none by default. */
  archivedState: Schema.optionalKey(Api.Archived),
};

/** A list endpoint's decoded query, as {@link toListRequest} reads it. */
export interface ListQuery {
  /** The decoded `filter` family. */
  readonly filter?: Filter.Node;
  /** The decoded `sort` parameter. */
  readonly sort?: ReadonlyArray<{ readonly field: string; readonly direction: "asc" | "desc" }>;
  /** The decoded {@link page} parameters. */
  readonly page?: { readonly cursor?: Page.Cursor; readonly size?: number };
  /** The text to search for. */
  readonly searchText?: string;
  /** Which archived entities to list. */
  readonly archivedState?: Api.Archived;
}

/** One condition of a filter, by where it goes in a `Query.Query`. */
interface Condition {
  readonly path: readonly ["eq" | "in", string] | readonly ["range", string, string];
  readonly value: unknown;
}

const unsupported = (path: Path, message: string): BizError.ValidationError =>
  new BizError.ValidationError({ issues: [new BizError.Issue({ path, message })] });

type Conditions = Result.Result<ReadonlyArray<Condition>, BizError.ValidationError>;

const refused: Conditions = Result.fail(
  unsupported(["filter"], "Only equality, set and range conditions that must all hold"),
);

/** The conditions of a filter that is a conjunction of those a `Query.Query` has. */
const conditionsOf = (node: Filter.Node): Conditions =>
  Match.value(node).pipe(
    Match.withReturnType<Conditions>(),
    Match.tag("And", ({ members }) =>
      Result.map(Result.all(Array.map(members, conditionsOf)), Array.flatten),
    ),
    Match.tag("In", ({ field, values }) =>
      Result.succeed([{ path: ["in", field], value: values }]),
    ),
    Match.tag("Compare", ({ op, field, value }) =>
      op === "ne"
        ? refused
        : Result.succeed([
            op === "eq" ? { path: ["eq", field], value } : { path: ["range", field, op], value },
          ]),
    ),
    Match.orElse(() => refused),
  );

/** The conditions as the members of a `Query.Query`; two on one field and operator are refused. */
const queryOf = (conditions: ReadonlyArray<Condition>) => {
  const repeated = Array.findFirst(conditions, ({ path }, index) =>
    Array.some(Array.take(conditions, index), (earlier) => earlier.path.join() === path.join()),
  );
  if (Option.isSome(repeated)) {
    return Result.fail(unsupported(repeated.value.path, "Only one such condition per field"));
  }
  const members = (kind: "eq" | "in") =>
    Record.fromEntries(
      Array.flatMap(conditions, ({ path, value }) =>
        path[0] === kind ? [[path[1], value] as const] : [],
      ),
    );
  const ranges = Array.flatMap(conditions, ({ path, value }) =>
    path[0] === "range" ? [{ field: path[1], bound: path[2], value }] : [],
  );
  return Result.succeed({
    eq: members("eq"),
    in: members("in"),
    range: Record.map(
      Array.groupBy(ranges, ({ field }) => field),
      (bounds) =>
        Record.fromEntries(Array.map(bounds, ({ bound, value }) => [bound, value] as const)),
    ),
  });
};

/** A record without its `undefined` members, which an optional key refuses. */
const present = Record.filter(Predicate.isNotUndefined);

/**
 * A list endpoint's decoded query as the list request of the module's RPC
 * (`Api.listRequest`), so both run one handler. effect-jsonapi's filter
 * grammar says more than a `Query.Query` can: a filter that isn't a
 * conjunction of equality, set and range conditions, or that names a field
 * the request doesn't allow, is a `BizError.ValidationError`, which the
 * endpoint declares as {@link InvalidQuery}.
 */
export const toListRequest = <Request>(
  request: Schema.Codec<Request, unknown>,
  { filter, sort, page: { cursor, size } = {}, searchText, archivedState }: ListQuery,
): Effect.Effect<Request, BizError.ValidationError> =>
  Effect.fromResult(
    Result.flatMap(
      Predicate.isUndefined(filter) ? Result.succeed([]) : conditionsOf(filter),
      queryOf,
    ),
  ).pipe(
    Effect.flatMap((conditions) =>
      BizError.decodeUnknown(Schema.toType(request))({
        query: {
          ...conditions,
          ...present({ sort, search: searchText, archived: archivedState }),
        },
        page: present({ limit: size, cursor }),
      }).pipe(
        // `parameterOf` reads a path from inside the `query` or `page` member.
        Effect.mapError(
          ({ issues }) =>
            new BizError.ValidationError({
              issues: Array.map(
                issues,
                ({ path, message }) => new BizError.Issue({ path: Array.drop(path, 1), message }),
              ),
            }),
        ),
      ),
    ),
  );

/** The links of a list's page. */
export interface PageLinks {
  /** The page itself. */
  readonly self: string;
  /** The page after it; left out on the last page. */
  readonly next?: string;
}

/**
 * The `self` and `next` links of a list's page. `query` is the request's
 * canonical parameters (effect-jsonapi's `Query.canonicalPairs`), which both
 * links carry; `next` is left out on the last page.
 */
export const pageLinks = (
  path: string,
  { nextCursor }: Page.Page<unknown>,
  query: ReadonlyArray<JsonApiQuery.Pair> = [],
): PageLinks => {
  const link = (pairs: ReadonlyArray<JsonApiQuery.Pair>) =>
    Array.isReadonlyArrayNonEmpty(pairs) ? `${path}?${JsonApiQuery.serialise(pairs)}` : path;
  const self = link(query);
  return Option.match(nextCursor, {
    onNone: () => ({ self }),
    onSome: (cursor) => ({
      self,
      next: link([
        ...Array.filter(query, ([name]) => name !== "page[cursor]"),
        ["page[cursor]", cursor],
      ]),
    }),
  });
};

/**
 * A handler for every endpoint of a group, by its identifier, with the
 * services they need beside the request. Annotate a module's exported record
 * of handlers with it: inferred, the emitted declarations grow very large.
 */
export type HandlersOf<Group extends HttpApiGroup.Constraint, Services> = {
  readonly [
    Name in HttpApiGroup.Endpoints<Group>["identifier"]
  ]: HttpApiEndpoint.HandlerWithIdentifier<
    HttpApiGroup.Endpoints<Group>,
    Name,
    HttpApiEndpoint.MiddlewareError<
      HttpApiEndpoint.WithIdentifier<HttpApiGroup.Endpoints<Group>, Name>
    >,
    Services
  >;
};

/** A page's items as a collection document of their resources, with its {@link pageLinks}. */
export const collectionOf = <A, Data extends Parameters<typeof Handlers.collection>[0][number]>(
  found: Page.Page<A>,
  resourceOf: (item: A) => Data,
  path: string,
  query: ReadonlyArray<JsonApiQuery.Pair>,
) =>
  Handlers.collection(Array.map(found.items, resourceOf), { links: pageLinks(path, found, query) });

/** The page a list's {@link page} parameters ask for, for a list that takes no {@link toListRequest}. */
export const pageRequestOf = ({
  page: { size, cursor } = {},
}: Pick<ListQuery, "page">): Api.PageRequest => ({
  ...(size !== undefined && { limit: size }),
  ...(cursor !== undefined && { cursor }),
});

/**
 * What two parameters that mean something only together name, such as an
 * account by its type and its id: `None` without either, and a
 * `BizError.ValidationError` of the one that is missing.
 */
export const pairOf = <First extends string, Second extends string>(
  query: { readonly [K in First | Second]?: string },
  [first, second]: readonly [type: First, id: Second],
): Effect.Effect<
  Option.Option<{ readonly type: string; readonly id: string }>,
  BizError.ValidationError
> =>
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
export const updateOf = <Id extends string, A, E, R>(
  params: { readonly id: Id },
  data: { readonly id: Id },
  update: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | BizError.ValidationError, R> =>
  data.id === params.id
    ? update
    : Effect.fail(BizError.invalid(["id"], "Not the id of the resource at this address"));
