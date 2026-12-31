import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Option from "effect/Option";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Actor from "../src/Actor.ts";
import * as Api from "../src/Api.ts";
import * as Audit from "../src/Audit.ts";
import * as BizError from "../src/BizError.ts";
import * as Decimal from "../src/Decimal.ts";
import * as Id from "../src/Id.ts";
import * as JsonApi from "../src/JsonApi.ts";
import type * as Query from "../src/Query.ts";
import * as Tenancy from "../src/Tenancy.ts";
import { Widget, WidgetId, Widgets, widget } from "./fixtures.ts";

/**
 * A sample module, `demo`, with one entity: its HTTP group and its RPC group
 * over the same commands.
 */

const ListWidgets = Api.listRequest({
  filter: { name: Schema.String, active: Schema.Boolean },
  range: { price: Decimal.Decimal },
  sort: ["name", "price"],
});

/** One error of each kind, by its tag. */
export const errors = {
  NotFound: new BizError.NotFound({ entity: "Widget", id: "w-1" }),
  AlreadyExists: new BizError.AlreadyExists({ entity: "Widget", key: "W-1" }),
  ValidationError: new BizError.ValidationError({
    issues: [
      new BizError.Issue({ path: ["lines", 0, "a/b"], message: "Expected a string" }),
      new BizError.Issue({ path: [], message: "Expected a line" }),
    ],
  }),
  ConcurrencyConflict: new BizError.ConcurrencyConflict({
    entity: "Widget",
    id: "w-1",
    expected: 1,
    actual: 2,
  }),
  InvalidTransition: new BizError.InvalidTransition({
    entity: "Widget",
    id: "w-1",
    from: "archived",
    command: "update",
  }),
  Forbidden: new BizError.Forbidden({
    action: "widget:archive",
    resource: 'Widget::"w-1"',
    trace: Option.some(
      new BizError.DecisionTrace({
        reason: "forbid",
        determining: [
          new BizError.DeterminingPolicy({
            policyId: "internal-policy",
            effect: "forbid",
            result: "matched",
          }),
        ],
      }),
    ),
  }),
  BusinessRuleViolation: new BizError.BusinessRuleViolation({
    code: "demo.too-heavy",
    reason: "The widget is too heavy",
    details: Option.some({ limit: "10" }),
  }),
  Unavailable: new BizError.Unavailable({ service: "Scales" }),
};

/** The tag of an error of {@link errors}. */
export const ErrorTag = Schema.Literals([
  "NotFound",
  "AlreadyExists",
  "ValidationError",
  "ConcurrencyConflict",
  "InvalidTransition",
  "Forbidden",
  "BusinessRuleViolation",
  "Unavailable",
]);

export type ErrorTag = typeof ErrorTag.Type;

// The commands both surfaces run.

const get = (id: WidgetId) => Widgets.use((widgets) => widgets.get(id));

const list = ({ query, page }: typeof ListWidgets.Type) =>
  Widgets.use((widgets) => widgets.find(query satisfies Query.Query<Widget>, page));

const create = Effect.fnUntraced(function* (name: string) {
  const id = yield* Id.generate(WidgetId);
  const created = new Widget({
    ...Struct.omit(widget(1), ["id", "name", "audit"]),
    id,
    name,
    audit: yield* Audit.created,
  });
  yield* Widgets.use((widgets) => widgets.insert(created));

  return created;
});

const archive = (id: WidgetId, version: number) =>
  Widgets.use((widgets) => widgets.archive(id, version));

const rename = Effect.fnUntraced(function* (id: WidgetId, name: string, version: number) {
  const current = yield* get(id);
  yield* Widgets.use((widgets) =>
    widgets.update(
      new Widget({
        ...Struct.omit(current, ["name", "audit"]),
        name,
        audit: new Audit.AuditFields({ ...Struct.omit(current.audit, ["version"]), version }),
      }),
    ),
  );
  return yield* get(id);
});

const fail = (tag: ErrorTag) => Effect.fail(errors[tag]);

// The HTTP surface.

const WidgetResource = Resource.make("widgets", {
  id: WidgetId,
  attributes: {
    name: Schema.String.pipe(Filter.able(["eq", "in"])),
    active: Resource.readOnlyAttribute(Schema.Boolean.pipe(Filter.able(["eq", "ne"]))),
    price: Resource.readOnlyAttribute(
      Decimal.Decimal.pipe(Filter.able(["gt", "gte", "lt", "lte"])),
    ),
  },
  meta: JsonApi.Meta,
});

const toResource = (entity: Widget) => ({
  type: "widgets" as const,
  id: entity.id,
  attributes: Struct.pick(entity, ["name", "active", "price"]),
  meta: JsonApi.metaOf(entity),
});

const widgetsQuery = JsonApiQuery.schema(WidgetResource, {
  filter: true,
  sort: ["name", "price"],
  page: JsonApi.page,
  parameters: JsonApi.listParameters,
});

const DemoApi = Group.make("demo")
  .add(
    Endpoint.get(WidgetResource, { identifier: "widget.get", error: JsonApi.NotFound }),
    Endpoint.list(WidgetResource, {
      identifier: "widget.list",
      query: widgetsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.create(WidgetResource, {
      identifier: "widget.create",
      idempotency: true,
      error: [JsonApi.AlreadyExists, JsonApi.ConcurrencyConflict],
    }),
    Endpoint.update(WidgetResource, {
      identifier: "widget.update",
      payload: JsonApi.updatePayload(WidgetResource),
      error: [JsonApi.NotFound, JsonApi.ConcurrencyConflict, JsonApi.InvalidTransition],
    }),
    Endpoint.action(WidgetResource, "widget.archive", {
      path: "/widgets/:id/archive",
      payload: JsonApi.VersionPayload,
      error: [JsonApi.NotFound, JsonApi.ConcurrencyConflict, JsonApi.InvalidTransition],
    }),
    Endpoint.collectionAction(WidgetResource, "widget.fail", {
      path: "/widgets/fail",
      payload: Schema.Struct({ meta: Schema.Struct({ error: ErrorTag }) }),
      success: HttpApiSchema.NoContent,
      error: [
        JsonApi.NotFound,
        JsonApi.AlreadyExists,
        JsonApi.ValidationError,
        JsonApi.ConcurrencyConflict,
        JsonApi.InvalidTransition,
        JsonApi.Forbidden,
        JsonApi.BusinessRuleViolation,
        JsonApi.Unavailable,
      ],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** A host's API with the sample module mounted. */
export const HostApi = HttpApi.make("host").add(DemoApi);

/** The sample module's HTTP handlers. */
export const DemoApiLive = HttpApiBuilder.group(HostApi, "demo", (handlers) =>
  handlers
    .handle("widget.get", ({ params }) =>
      Effect.map(get(params.id), (found) => Handlers.data(toResource(found))),
    )
    .handle("widget.list", ({ query }) =>
      Effect.map(Effect.flatMap(JsonApi.toListRequest(ListWidgets, query), list), (page) =>
        Handlers.collection(page.items.map(toResource), {
          links: JsonApi.pageLinks(
            "/widgets",
            page,
            JsonApiQuery.canonicalPairs(widgetsQuery)(query),
          ),
        }),
      ),
    )
    .handle("widget.create", ({ payload }) =>
      Effect.map(create(payload.data.attributes.name), (created) =>
        Handlers.data(toResource(created)),
      ),
    )
    .handle("widget.update", ({ params, payload: { data } }) =>
      Effect.map(
        rename(params.id, data.attributes?.name ?? "Unnamed", data.meta.version),
        (updated) => Handlers.data(toResource(updated)),
      ),
    )
    .handle("widget.archive", ({ params, payload }) =>
      Effect.map(archive(params.id, payload.meta.version), (archived) =>
        Handlers.data(toResource(archived)),
      ),
    )
    .handle("widget.fail", ({ payload }) => fail(payload.meta.error)),
);

// The RPC surface.

/** The sample module's RPC group. */
export const DemoRpcs = RpcGroup.make(
  Rpc.make("widget.get", {
    payload: { id: WidgetId },
    success: Widget,
    error: Api.Errors,
  }),
  Rpc.make("widget.list", {
    payload: ListWidgets,
    success: Api.page(Widget),
    error: Api.Errors,
  }),
  Rpc.make("widget.archive", {
    payload: { id: WidgetId, version: Audit.Version },
    success: Widget,
    error: Api.Errors,
  }),
  Rpc.make("widget.fail", { payload: { error: ErrorTag }, error: Api.Errors }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("demo.")
  .middleware(Api.RpcContext);

/** The sample module's RPC handlers. */
export const DemoRpcsLive = DemoRpcs.toLayer({
  "demo.widget.get": ({ id }) => get(id),
  "demo.widget.list": list,
  "demo.widget.archive": ({ id, version }) => archive(id, version),
  "demo.widget.fail": ({ error }) => fail(error),
});

/** The caller the tests act for. */
export const caller: Api.Caller = {
  tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1"),
  companyId: Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1"),
  actor: Actor.system("importer"),
};
