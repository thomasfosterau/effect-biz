# HTTP and RPC APIs

Every module offers its commands on two surfaces, which run the same handlers:

- **HTTP**: a [JSON:API v1.1](https://jsonapi.org/format/1.1/) group on [`@thomasfosterau/effect-jsonapi`](https://www.npmjs.com/package/@thomasfosterau/effect-jsonapi), with the conventions in `./JsonApi`.
- **RPC**: a typed `effect/rpc` group, with the conventions in `./Api`.

`./JsonApi` is the one module of core that imports effect-jsonapi, an optional peer: install it only if you use this subpath.

```sh
pnpm add @thomasfosterau/effect-jsonapi
```

A domain module exports its groups from its own `./HttpApi` and `./Rpc` subpaths and never from its root, so a consumer of the services alone doesn't need the peer.

## Naming

|  | Convention | Example |
| --- | --- | --- |
| Group | One per module, named after it; it is the OpenAPI tag | `parties` |
| Command | `entity.command`, on both surfaces | `customer.archive` |
| Operation id, RPC tag | `module.entity.command` | `parties.customer.archive` |
| Resource type | Kebab-case plural | `sales-orders` |
| Action | `POST /{type}/{id}/{name}`, for a command that isn't create, read, update or delete | `POST /customers/{id}/archive` |

An RPC group gets its tags from `RpcGroup`'s `prefix("parties.")`. `Endpoint.action` uses the action's name as its identifier, so give it `entity.command` as the name and set its `path`. An action that changes an entity takes `JsonApi.VersionPayload` (`{ "meta": { "version": 3 } }`), the version from the resource's `meta`.

An update is a JSON:API `PATCH` that carries the same version in the resource object's `meta`, where the read returned it. Give `Endpoint.update` the `payload` `JsonApi.updatePayload(resource)`, and pass `payload.data.meta.version` to the command. One without a version is a 400, and a stale one a `ConcurrencyConflict`.

## Unknown names

A schema ignores a name it doesn't have. In a request that is a mistake worth refusing: a misspelt condition would list everything, and a misspelt version would change whatever is stored. Give every group `Api.requestOptions`, as below: `.annotateRpcs(Rpc.ParseOptions, Api.requestOptions)` over RPC, and `.annotate(HttpApi.PayloadParseOptions, Api.requestOptions)` over HTTP. `RpcTest` doesn't encode requests, so it can't show this in a test.

## Who a request acts for

The host implements `Api.RequestContext` once, over its own authentication: `resolve(headers)` returns the tenant, company and actor, or fails with `Api.Unauthenticated`, `Forbidden` or `Unavailable`. It must check that the authenticated principal may act for the tenant and company the request names. `JsonApi.HttpContext` and `Api.RpcContext` are the middleware that provide the result to handlers.

A module that authorises its own commands also needs effect-auth's principal. Its handlers run in `Authorization.withCallerPrincipal`, which provides the `principal` of the `Api.Caller`, so a host that mounts such a module returns one: `{ tenantId, companyId, principal, actor: Authorization.toActor(principal) }`. Without it, the module's handlers are a defect.

Add them **last** to a group. A middleware covers only what was added before it, and the last one runs first, which an idempotent endpoint relies on.

`Api.layerCaller(caller)` makes every request act for one caller. It authenticates nothing: use it in tests, or behind a private service with one tenant.

## A module on both surfaces

```ts
import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApi, HttpApiBuilder } from "effect/http-api";
import { Rpc, RpcGroup, RpcTest } from "effect/rpc";
import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";

// The list both surfaces take: only these fields can be filtered and sorted by.
const ListCompanies = Api.listRequest({
  filter: { legalName: Schema.String },
  range: {},
  sort: ["legalName"],
});

// HTTP

const CompanyResource = Resource.make("companies", {
  id: Tenancy.CompanyId,
  attributes: { legalName: Schema.String.pipe(Filter.able(["eq", "in"])) },
  meta: JsonApi.Meta,
});

const toResource = (company: Company.Company) => ({
  type: "companies" as const,
  id: company.id,
  attributes: { legalName: company.legalName },
  meta: JsonApi.metaOf(company),
});

const companiesQuery = JsonApiQuery.schema(CompanyResource, {
  filter: true,
  sort: ["legalName"],
  page: JsonApi.page,
  parameters: JsonApi.listParameters,
});

const OrgApi = Group.make("org")
  .add(
    Endpoint.list(CompanyResource, {
      identifier: "company.list",
      query: companiesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(CompanyResource, "company.archive", {
      path: "/companies/:id/archive",
      payload: JsonApi.VersionPayload,
      error: [JsonApi.NotFound, JsonApi.ConcurrencyConflict, JsonApi.InvalidTransition],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const HostApi = HttpApi.make("host").add(OrgApi);

const OrgApiLive = HttpApiBuilder.group(HostApi, "org", (handlers) =>
  handlers
    .handle("company.list", ({ query }) =>
      JsonApi.toListRequest(ListCompanies, query).pipe(
        Effect.flatMap((request) => Company.find(request.query, request.page)),
        Effect.map((page) =>
          Handlers.collection(page.items.map(toResource), {
            links: JsonApi.pageLinks(
              "/companies",
              page,
              JsonApiQuery.canonicalPairs(companiesQuery)(query),
            ),
          }),
        ),
      ),
    )
    .handle("company.archive", ({ params, payload }) =>
      Effect.map(Company.archive(params.id, payload.meta.version), (company) =>
        Handlers.data(toResource(company)),
      ),
    ),
);

// RPC

const OrgRpcs = RpcGroup.make(
  Rpc.make("company.list", {
    payload: ListCompanies,
    success: Api.page(Company.Company),
    error: Api.Errors,
  }),
  Rpc.make("company.archive", {
    payload: { id: Tenancy.CompanyId, version: Audit.Version },
    success: Company.Company,
    error: Api.Errors,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("org.")
  .middleware(Api.RpcContext);

const OrgRpcsLive = OrgRpcs.toLayer({
  "org.company.list": ({ query, page }) => Company.find(query, page),
  "org.company.archive": ({ id, version }) => Company.archive(id, version),
});

// The host: one caller, and companies in memory.

const caller: Api.Caller = {
  tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
  companyId: Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
  actor: Actor.system("scheduler"),
};

const services = Layer.mergeAll(Company.layerMemory, Id.layerSequential, Localisation.layerDefault);

const layer = Layer.merge(OrgApiLive.pipe(HttpRouter.provideRequest(services)), OrgRpcsLive).pipe(
  Layer.provideMerge(Layer.merge(JsonApi.layer, Api.layerRpc)),
  Layer.provide(Api.layerCaller(caller)),
  Layer.provideMerge(services),
);

const program = Effect.gen(function* () {
  const created = yield* Company.create({
    legalName: "Example Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: Currency.make("AUD"),
    country: Company.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
  }).pipe(Api.withCaller(caller));

  const http = yield* Testing.httpClient(HostApi, ["org"]);
  const rpc = yield* RpcTest.makeClient(OrgRpcs);

  const listed = yield* http.org["company.list"]({
    query: { filter: Filter.eq("legalName", "Example Pty Ltd") },
  });
  console.log(listed.data.map(({ attributes }) => attributes.legalName)); // ["Example Pty Ltd"]

  // A stale version fails with the same error on both surfaces.
  const version = created.audit.version + 1;
  const overHttp = yield* Effect.flip(
    http.org["company.archive"]({ params: { id: created.id }, payload: { meta: { version } } }),
  );
  const overRpc = yield* Effect.flip(rpc["org.company.archive"]({ id: created.id, version }));
  console.log(overHttp._tag, overRpc._tag); // "ConcurrencyConflict" "ConcurrencyConflict"
});

await Effect.runPromise(program.pipe(Effect.provide(layer), Effect.scoped));
```

HTTP handlers get the module's services per request, through `HttpRouter.provideRequest`.

## Errors

A handler fails with the `BizError` its service raised, and a typed client on either surface gets that same error back. An RPC declares `Api.Errors`. An HTTP endpoint declares each error it can raise from `./JsonApi`, which encodes it as a JSON:API error document. `JsonApi.HttpContext` declares `Unauthenticated`, `Forbidden` and `Unavailable` for the whole group, so an endpoint need not repeat them.

| Error                                               | Status | `code`                    |
| --------------------------------------------------- | ------ | ------------------------- |
| `JsonApi.InvalidQuery` (a list's `ValidationError`) | 400    | `validation_error`        |
| `Unauthenticated`                                   | 401    | `unauthenticated`         |
| `Forbidden`                                         | 403    | `forbidden`               |
| `NotFound`                                          | 404    | `not_found`               |
| `AlreadyExists`                                     | 409    | `already_exists`          |
| `ConcurrencyConflict`                               | 409    | `concurrency_conflict`    |
| `InvalidTransition`                                 | 409    | `invalid_transition`      |
| `ValidationError`                                   | 422    | `validation_error`        |
| `BusinessRuleViolation`                             | 422    | `business_rule_violation` |
| `Unsupported`                                       | 501    | `unsupported`             |
| `Unavailable`                                       | 503    | `unavailable`             |

The error's fields are in `meta`, so a broken rule's own code is `meta.code`. A `ValidationError` has one error object per issue, with a `source.pointer` to the attribute; `InvalidQuery` has a `source.parameter` instead. `Forbidden` leaves out its `trace` on both surfaces, because policy ids are the host's own.

## Lists

`Api.listRequest` names the fields a list may be filtered and sorted by. Over HTTP the same request is spelled:

| Parameter | Meaning |
| --- | --- |
| `filter[name]=…`, `filter[price][gte]=…` | effect-jsonapi's filter grammar, for the attributes marked `Filter.able` |
| `sort=name,-price` | Sort fields, `-` for descending |
| `page[size]`, `page[cursor]` | The page size, and the cursor from the previous page's `next` link |
| `searchText` | A text search |
| `archivedState` | `exclude` (the default), `include` or `only` |

`JsonApi.toListRequest` turns the decoded parameters into the request. A filter that a `Query.Query` can't express (`or`, `not`, `ne`, or two conditions on one field and operator) is answered with a 400. `JsonApi.pageLinks` makes the `self` and `next` links.

## Idempotent creates

An endpoint declared with `idempotency: true` accepts an `Idempotency-Key` header, and answers a repeated key with the first response. Its host provides `JsonApi.layerIdempotency(store)` over an effect-jsonapi `Idempotency.Store`; `Idempotency.memoryStore()` is for tests and a single process. A key belongs to the tenant, company and actor that sent it, so it never replays another caller's response.

## Clients

A module's `./Client` has typed clients of both its surfaces for browsers, as [purchasing's](../purchasing/apis.md#calling-it-from-a-browser-client) does. It shares the groups with the host, so a module keeps them in files apart from their handlers, and apart from anything that needs a service or storage. `./HttpApi` and `./Rpc` export them again for the host. `vp run check` bundles every `./Client` and fails on Node built-ins and core's server code. effect-jsonapi still brings some server middleware of its own into the JSON:API client, so the RPC client is the smaller one.

## Testing

`Testing.httpClient(api, groups)` serves groups in process and returns their typed client, and `RpcTest.makeClient(group)` does the same for RPC, as above.
