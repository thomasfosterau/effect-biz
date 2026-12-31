import { describe, expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Idempotency from "@thomasfosterau/effect-jsonapi/Idempotency";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Record from "effect/Record";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Schema from "effect/Schema";
import * as Api from "../src/Api.ts";
import * as Decimal from "../src/Decimal.ts";
import * as Id from "../src/Id.ts";
import * as JsonApi from "../src/JsonApi.ts";
import * as Page from "../src/Page.ts";
import * as Tenancy from "../src/Tenancy.ts";
import * as Testing from "../src/Testing.ts";
import {
  DemoApiLive,
  DemoRpcs,
  DemoRpcsLive,
  ErrorTag,
  HostApi,
  caller,
  errors,
} from "./Api.fixtures.ts";
import { Widgets, widget, widgetsLayer } from "./fixtures.ts";

const otherTenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");

const services = Layer.merge(widgetsLayer, Id.layerSequential);

/** The sample module over both surfaces, for the caller of `context`. */
const demo = (context: Layer.Layer<Api.RequestContext>) =>
  Layer.merge(DemoApiLive.pipe(HttpRouter.provideRequest(services)), DemoRpcsLive).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        JsonApi.layer,
        Api.layerRpc,
        JsonApi.layerIdempotency(Idempotency.memoryStore()),
      ),
    ),
    Layer.provideMerge(Layer.merge(context, services)),
  );

const clients = Effect.all(
  {
    http: Effect.map(Testing.httpClient(HostApi, ["demo"]), (client) => client.demo),
    rpc: RpcTest.makeClient(DemoRpcs),
  },
  { concurrency: 1 },
);

const seed = Effect.forEach(
  [1, 2, 3],
  (id) => Widgets.use((widgets) => widgets.insert(widget(id))),
  { concurrency: 1 },
).pipe(Api.withCaller(caller));

const statuses: Record<ErrorTag, number> = {
  NotFound: 404,
  AlreadyExists: 409,
  ValidationError: 422,
  ConcurrencyConflict: 409,
  InvalidTransition: 409,
  Forbidden: 403,
  BusinessRuleViolation: 422,
  Unavailable: 503,
};

/** The caller, refused without an `authorization` header; `x-tenant` names another tenant. */
const byHeader = Layer.succeed(Api.RequestContext, {
  resolve: (headers) =>
    headers.authorization === undefined
      ? Effect.fail(new Api.Unauthenticated())
      : Effect.succeed({
          ...caller,
          tenantId: headers["x-tenant"] === undefined ? caller.tenantId : otherTenant,
        }),
});

class RequestFailed extends Schema.TaggedError<RequestFailed, { readonly brand: unique symbol }>()(
  "RequestFailed",
  {
    cause: Schema.Defect(),
  },
) {}

const promised = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new RequestFailed({ cause }) });

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** Sends requests to the sample module as web requests, for the caller their headers name. */
const webHandler = Effect.acquireRelease(
  Effect.sync(() =>
    HttpRouter.toWebHandler(
      HttpApiBuilder.layer(HostApi).pipe(
        Layer.provide(demo(byHeader)),
        Layer.provideMerge(HttpServer.layerServices),
      ),
      { disableLogger: true },
    ),
  ),
  ({ dispose }) => Effect.orDie(promised(dispose)),
).pipe(
  Effect.map(
    ({ handler }) =>
      (
        headers: Record<string, string>,
        method = "POST",
        path = "",
        body = '{"data":{"type":"widgets","attributes":{"name":"Anvil"}}}',
      ) =>
        promised(() =>
          handler(
            new Request(`http://localhost/widgets${path}`, {
              method,
              headers: { "content-type": "application/vnd.api+json", ...headers },
              body,
            }),
          ),
        ),
  ),
);

/** The named schemas of a response, each a component of the document. */
const schemasOf = (response: OpenApi.OpenApiSpecResponse): ReadonlyArray<string> =>
  Array.from(
    encodeJson(response).matchAll(/#\/components\/schemas\/(\w+)/g),
    ([, name]) => name ?? "",
  );

describe("a list request", () => {
  it("refuses a name it does not know, wherever it is, as a group decodes it", () => {
    const request = Api.listRequest({
      filter: { name: Schema.String },
      range: { price: Decimal.Decimal },
      sort: ["name"],
    });
    const accepts = (query: Schema.Json, page: Schema.Json = {}) =>
      Exit.isSuccess(Schema.decodeUnknownExit(request)({ query, page }, Api.requestOptions));
    expect(accepts({ eq: { name: "a" }, range: { price: { gte: "1" } } }, { limit: 1 })).toBe(true);
    const misspelt = [
      { eq: { nmae: "a" } },
      { in: { nmae: ["a"] } },
      { range: { prcie: { gte: "1" } } },
      { range: { price: { from: "1" } } },
      { sort: [{ field: "name", order: "desc" }] },
      { equals: { name: "a" } },
    ];
    expect(misspelt.filter((query) => accepts(query))).toEqual([]);
    expect(accepts({}, { size: 1 })).toBe(false);
  });
});

describe("the OpenAPI document", () => {
  it("tags operations by module and names them module.entity.command", () => {
    const { paths, tags } = OpenApi.fromApi(HostApi);
    const operations = Record.toEntries(paths).flatMap(([path, { get, post, patch }]) =>
      [get, post, patch].flatMap((operation) =>
        operation === undefined
          ? []
          : [
              {
                path,
                id: operation.operationId,
                tags: operation.tags,
                parameters: operation.parameters.map(({ name }) => name),
                responses: Record.toEntries(operation.responses).map(([status, response]) =>
                  [status, ...schemasOf(response)].join(" "),
                ),
              },
            ],
      ),
    );
    expect({ tags, operations }).toMatchSnapshot();
  });
});

describe("Errors", () => {
  it.effect("keeps a denial's policies off the wire", () =>
    Effect.gen(function* () {
      const wire = yield* Schema.encodeEffect(Api.Errors)(errors.Forbidden);
      expect(wire).toStrictEqual({
        _tag: "Forbidden",
        action: "widget:archive",
        resource: 'Widget::"w-1"',
      });
    }),
  );
});

layer(demo(Api.layerCaller(caller)))("a module over HTTP and RPC", (it) => {
  it.effect.each(ErrorTag.literals)("answers %s with its status, and the same error", (tag) =>
    Effect.gen(function* () {
      const { http, rpc } = yield* clients;
      const request = { payload: { meta: { error: tag } } };
      const response = yield* http["widget.fail"]({ ...request, responseMode: "response-only" });
      expect(response.status).toBe(statuses[tag]);
      expect(yield* response.json).toMatchSnapshot();

      const overHttp = yield* Effect.flip(http["widget.fail"](request));
      // The in-memory RPC transport doesn't serialise, so do it here.
      const overRpc = yield* Effect.flip(rpc["demo.widget.fail"]({ error: tag })).pipe(
        Effect.flatMap(Schema.encodeUnknownEffect(Api.Errors)),
        Effect.flatMap(Schema.decodeUnknownEffect(Api.Errors)),
      );
      expect(overHttp).toStrictEqual(overRpc);
    }),
  );
});

layer(demo(Api.layerCaller(caller)))("a list over HTTP and RPC", (it) => {
  it.effect("pages, filters and sorts alike", () =>
    Effect.gen(function* () {
      yield* seed;
      const { http, rpc } = yield* clients;
      const query = {
        filter: Filter.and(
          Filter.gte("price", BigDecimal.fromNumberUnsafe(2)),
          Filter.eq("active", true),
        ),
        sort: [{ field: "price", direction: "desc" }],
        page: { size: 1 },
      } as const;
      const first = yield* http["widget.list"]({ query });
      const page = yield* rpc["demo.widget.list"]({
        query: {
          eq: { active: true },
          range: { price: { gte: BigDecimal.fromNumberUnsafe(2) } },
          sort: [{ field: "price", direction: "desc" }],
        },
        page: { limit: 1 },
      });
      expect(first.data.map(({ attributes }) => attributes.name)).toStrictEqual(["Widget 3"]);
      expect(page.items.map(({ name }) => name)).toStrictEqual(["Widget 3"]);

      const second = yield* http["widget.list"]({
        query: {
          ...query,
          page: { size: 1, cursor: Option.getOrElse(page.nextCursor, () => Page.Cursor.make("")) },
        },
      });
      expect(second.data.map(({ attributes }) => attributes.name)).toStrictEqual(["Widget 2"]);
      expect(second.links).not.toHaveProperty("next");
    }),
  );

  it.effect("answers a bad query with a 400 naming the parameter", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const price = (amount: number) => Filter.gt("price", BigDecimal.fromNumberUnsafe(amount));
      const queries = [
        { page: { cursor: Page.Cursor.make("nonsense") } },
        { filter: Filter.ne("active", true) },
        { filter: Filter.and(price(1), price(2)) },
      ];
      const parameters = yield* Effect.forEach(
        queries,
        (query) =>
          http["widget.list"]({ query, responseMode: "response-only" }).pipe(
            Effect.flatMap((response) => response.json),
          ),
        { concurrency: 1 },
      );
      expect(parameters).toMatchObject(
        ["page[cursor]", "filter", "filter[price][gt]"].map((parameter) => ({
          errors: [{ status: "400", source: { parameter } }],
        })),
      );
    }),
  );
});

layer(demo(Api.layerCaller(caller)))("an update over HTTP", (it) => {
  it.effect("changes the version it names, refuses a stale one, and needs one", () =>
    Effect.gen(function* () {
      yield* seed;
      const { http } = yield* clients;
      const { id } = widget(1);
      const send = (version: number) =>
        http["widget.update"]({
          params: { id },
          payload: {
            data: { type: "widgets", id, attributes: { name: "Anvil" }, meta: { version } },
          },
        });
      const { data } = yield* send(1);
      expect([data.attributes.name, data.meta?.version]).toStrictEqual(["Anvil", 2]);
      expect(yield* Effect.flip(send(1))).toMatchObject({
        _tag: "ConcurrencyConflict",
        expected: 1,
        actual: 2,
      });
      const unversioned = yield* webHandler;
      const body = encodeJson({ data: { type: "widgets", id, attributes: { name: "Anvil" } } });
      const headers = { authorization: "Bearer t" };
      const response = yield* unversioned(headers, "PATCH", `/${id}`, body);
      expect(response.status).toBe(400);
    }),
  );
});

describe("a request's caller", () => {
  it.effect("is asked to authenticate when it is unknown", () =>
    Effect.gen(function* () {
      const send = yield* webHandler;
      const response = yield* send({ "idempotency-key": "k1" });
      expect(response.status).toBe(401);
      const body = yield* promised(() => response.json());
      expect(body).toMatchObject({ errors: [{ status: "401", code: "unauthenticated" }] });
    }),
  );

  it.effect("replays an idempotency key to the tenant that sent it only", () =>
    Effect.gen(function* () {
      const send = yield* webHandler;
      const headers = { authorization: "Bearer t", "idempotency-key": "k1" };
      const text = (response: Response) => promised(() => response.text());
      const first = yield* send(headers);
      const retried = yield* send(headers);
      const elsewhere = yield* send({ ...headers, "x-tenant": "other" });
      expect([first.status, retried.status, elsewhere.status]).toStrictEqual([201, 201, 201]);
      const created = yield* text(first);
      expect(yield* text(retried)).toBe(created);
      expect(yield* text(elsewhere)).not.toBe(created);
    }),
  );
});
