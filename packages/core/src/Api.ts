/**
 * What every module's HTTP and RPC surfaces share: who a request acts for,
 * how its errors look on the wire, and how a list is asked for and answered.
 *
 * A host implements {@link RequestContext} once, over its own
 * authentication. {@link RpcContext} then gives each RPC handler the tenant,
 * the company and the actor; `./JsonApi`'s `HttpContext` does the same over
 * HTTP. A command is named `module.entity.command` on both.
 *
 * See {@link RpcContext} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Struct from "effect/Struct";
import * as Actor from "./Actor.js";
import * as BizError from "./BizError.js";
import * as Page from "./Page.js";
import * as Tenancy from "./Tenancy.js";

/**
 * Raised when a request carries no valid credentials. It belongs to the API
 * boundary, not to `BizError`: no command raises it.
 */
export class Unauthenticated extends Schema.TaggedError<
  Unauthenticated,
  { readonly brand: unique symbol }
>()("Unauthenticated", {}) {
  /** A fixed message. */
  override get message(): string {
    return "Authentication is required";
  }
}

/**
 * `BizError.Forbidden` as an API sends it: without its `trace`, whose policy
 * ids are the host's own and for its audit log only.
 */
export const Forbidden: Schema.Codec<
  BizError.Forbidden,
  { readonly _tag: "Forbidden"; readonly action: string; readonly resource: string }
> = Schema.Struct({
  _tag: Schema.tag("Forbidden"),
  action: Schema.String,
  resource: Schema.String,
}).pipe(
  Schema.decodeTo(
    BizError.Forbidden,
    SchemaTransformation.transform({
      decode: (wire) => wire,
      encode: ({ _tag, action, resource }) => ({ _tag, action, resource }),
    }),
  ),
);

/** `BizError.Forbidden`, as an API sends it. */
export type Forbidden = typeof Forbidden.Type;

/** The shared error channel as an RPC's `error`: `BizError.BizError` with {@link Forbidden}. */
export const Errors = Schema.Union([
  BizError.NotFound,
  BizError.AlreadyExists,
  BizError.ValidationError,
  BizError.ConcurrencyConflict,
  BizError.InvalidTransition,
  Forbidden,
  BizError.BusinessRuleViolation,
  BizError.Unavailable,
  BizError.Unsupported,
]);

/** Any error of the shared channel. */
export type Errors = typeof Errors.Type;

/** Why a request's caller could not be established. */
export const ContextError = Schema.Union([Unauthenticated, Forbidden, BizError.Unavailable]);

/** Why a request's caller could not be established. */
export type ContextError = typeof ContextError.Type;

/** Who a request acts for: its tenant, its company and its actor. */
export interface Caller {
  /** The tenant whose rows the request may read and write. */
  readonly tenantId: Tenancy.TenantId;
  /** The company, within the tenant, that its commands act for. */
  readonly companyId: Tenancy.CompanyId;
  /** The principal its writes are recorded under. */
  readonly actor: Actor.Actor;
  /**
   * The effect-auth entity its commands are authorised as (`User::"ana"`),
   * which a module that authorises its own commands needs. It is never worked
   * out from the actor, whose kind is not an entity type.
   */
  readonly principal?: Principal;
}

/** An authenticated principal, as effect-auth's `EntityRef`. */
export interface Principal {
  /** Its entity type: `"User"`. */
  readonly type: string;
  /** Its id: the host's own. */
  readonly id: string;
}

/**
 * The {@link Caller} a handler runs for.
 *
 * @effect-leakable-service
 */
export class CurrentCaller extends Context.Service<CurrentCaller, Caller>()(
  "@effect-biz/Api/CurrentCaller",
) {}

/** The services a {@link Caller} provides to a handler. */
export type CallerServices =
  | Tenancy.TenantContext
  | Tenancy.CompanyContext
  | Actor.CurrentActor
  | CurrentCaller;

/**
 * How the host tells who a request acts for, from its headers. The host
 * implements it over its own authentication, and must check that the
 * authenticated principal may act for the tenant and company it names.
 */
export class RequestContext extends Context.Service<
  RequestContext,
  {
    /** The caller of a request with these headers. */
    readonly resolve: (headers: Headers.Headers) => Effect.Effect<Caller, ContextError>;
  }
>()("@effect-biz/Api/RequestContext") {}

/**
 * A {@link RequestContext} under which every request acts for one caller:
 * for tests, and for a private service with one tenant. It authenticates
 * nothing.
 */
export const layerCaller = (caller: Caller): Layer.Layer<RequestContext> =>
  Layer.succeed(RequestContext, { resolve: () => Effect.succeed(caller) });

/** Runs an effect for a caller: provides its tenant, company and actor, and the caller itself. */
export const withCaller =
  (caller: Caller) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, Exclude<R, CallerServices>> =>
    Effect.provideContext(
      self,
      Context.make(Tenancy.TenantContext, { tenantId: caller.tenantId }).pipe(
        Context.add(Tenancy.CompanyContext, { companyId: caller.companyId }),
        Context.add(Actor.CurrentActor, caller.actor),
        Context.add(CurrentCaller, caller),
      ),
    );

/**
 * The RPC middleware that provides a request's tenant, company and actor to
 * its handler. Add it to a module's group last, so it covers every RPC.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import { Rpc, RpcGroup, RpcTest } from "effect/rpc";
 * import { Schema } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const DemoRpcs = RpcGroup.make(Rpc.make("actor.current", { success: Schema.String }))
 *   .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
 *   .prefix("demo.")
 *   .middleware(Api.RpcContext);
 *
 * const DemoRpcsLive = DemoRpcs.toLayer({
 *   "demo.actor.current": () => Effect.map(Actor.current, (actor) => actor.id),
 * });
 *
 * const caller = Api.layerCaller({
 *   tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *   companyId: Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
 *   actor: Actor.system("scheduler"),
 * });
 *
 * const program = Effect.gen(function* () {
 *   const client = yield* RpcTest.makeClient(DemoRpcs);
 *   return yield* client["demo.actor.current"]();
 * });
 *
 * const layer = Layer.merge(DemoRpcsLive, Api.layerRpc.pipe(Layer.provide(caller)));
 * console.log(Effect.runSync(program.pipe(Effect.provide(layer), Effect.scoped))); // "scheduler"
 * ```
 */
export class RpcContext extends RpcMiddleware.Service<RpcContext, { provides: CallerServices }>()(
  "@effect-biz/Api/RpcContext",
  { error: ContextError },
) {}

/** {@link RpcContext} over the host's {@link RequestContext}. */
export const layerRpc: Layer.Layer<RpcContext, never, RequestContext> = Layer.effect(
  RpcContext,
  RequestContext.useSync(
    ({ resolve }) =>
      (effect, { headers }) =>
        Effect.flatMap(resolve(headers), (caller) => withCaller(caller)(effect)),
  ),
);

/** A page of a list's items, as an RPC's `success`: a `Page.Page` of them. */
export const page = <Item extends Schema.Top>(item: Item) =>
  Schema.Struct({
    /** The page's items, in the query's order. */
    items: Schema.Array(item),
    /** The cursor of the next page; an omitted key on the last. */
    nextCursor: Schema.OptionFromOptionalKey(Page.Cursor),
  });

/** Which archived entities a list sees, as `Query.Archived`. */
export const Archived = Schema.Literals(["exclude", "include", "only"]);

/** Which archived entities a list sees. */
export type Archived = typeof Archived.Type;

/** The optional bounds a range puts on a field of this schema. */
export type Bounds<S extends Schema.Top> = Schema.optionalKey<
  Schema.Struct<{
    readonly gt: Schema.optionalKey<S>;
    readonly gte: Schema.optionalKey<S>;
    readonly lt: Schema.optionalKey<S>;
    readonly lte: Schema.optionalKey<S>;
  }>
>;

/** {@link Bounds} over each field of a struct. */
export interface BoundsLambda extends Struct.Lambda {
  <S extends Schema.Top>(self: S): Bounds<S>;
  readonly "~lambda.out": this["~lambda.in"] extends Schema.Top
    ? Bounds<this["~lambda.in"]>
    : never;
}

/** A field's schema as the optional bounds a range puts on it. */
const bounds = Struct.lambda<BoundsLambda>((field: Schema.Top) =>
  Schema.optionalKey(
    Schema.Struct({
      gt: Schema.optionalKey(field),
      gte: Schema.optionalKey(field),
      lt: Schema.optionalKey(field),
      lte: Schema.optionalKey(field),
    }),
  ),
);

/**
 * How a module's groups decode a request: a name the schema does not have is
 * refused. Ignored, a misspelt condition would list everything, and a misspelt
 * version would change whatever is stored. Give it to an RPC group with
 * `annotateRpcs(Rpc.ParseOptions, Api.requestOptions)`, and to an HTTP group
 * with `annotate(HttpApi.PayloadParseOptions, Api.requestOptions)`.
 */
export const requestOptions = { onExcessProperty: "error" } as const;

/** Which page of a list to read: a `Page.Request`, as an RPC's payload carries it. */
export const PageRequest = Schema.Struct({
  limit: Schema.optionalKey(Schema.Int),
  cursor: Schema.optionalKey(Page.Cursor),
});

/** Which page of a list to read. */
export type PageRequest = typeof PageRequest.Type;

/** What {@link listRequest} takes: the fields of an entity a list may name. */
export interface ListOptions<
  Filter extends Schema.Struct.Fields,
  Range extends Schema.Struct.Fields,
  Sort extends ReadonlyArray<string>,
> {
  /** The fields it may be filtered by a value or a set of values of, with their schemas. */
  readonly filter: Filter;
  /** The ordered fields it may be filtered by a range of, with their schemas. */
  readonly range: Range;
  /** The ordered fields it may be sorted by. */
  readonly sort: Sort;
}

/**
 * The request of a module's list command, as an RPC's `payload`: a
 * `Query.Query` over the fields allowed, and the `Page.Request`. `./JsonApi`
 * decodes a list's query parameters into the same request, so one handler
 * serves both. A group with {@link requestOptions} refuses a field that is
 * not allowed; without them it is ignored.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 *
 * const ListCompanies = Api.listRequest({
 *   filter: { country: Schema.String },
 *   range: {},
 *   sort: ["legalName"],
 * });
 *
 * const request = Schema.decodeUnknownSync(ListCompanies)({
 *   query: { eq: { country: "AU" }, sort: [{ field: "legalName" }] },
 *   page: { limit: 20 },
 * });
 * console.log(request.query.eq?.country); // "AU"
 * ```
 */
export const listRequest = <
  const Filter extends Schema.Struct.Fields,
  const Range extends Schema.Struct.Fields,
  const Sort extends ReadonlyArray<string>,
>(
  options: ListOptions<Filter, Range, Sort>,
) =>
  Schema.Struct({
    /** What to list, and in which order. */
    query: Schema.Struct({
      eq: Schema.optionalKey(Schema.Struct(Struct.map(options.filter, Schema.optionalKey))),
      in: Schema.optionalKey(
        Schema.Struct(Struct.map(Struct.map(options.filter, Schema.Array), Schema.optionalKey)),
      ),
      range: Schema.optionalKey(Schema.Struct(Struct.map(options.range, bounds))),
      search: Schema.optionalKey(Schema.String),
      archived: Schema.optionalKey(Archived),
      sort: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            field: Schema.Literals(options.sort),
            direction: Schema.optionalKey(Schema.Literals(["asc", "desc"])),
          }),
        ),
      ),
    }),
    /** Which page of it to read. */
    page: PageRequest,
  });
