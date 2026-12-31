import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type * as Actor from "../src/Actor.ts";
import * as Audit from "../src/Audit.ts";
import * as Entity from "../src/Entity.ts";
import * as Id from "../src/Id.ts";
import * as Memory from "../src/Memory.ts";
import type * as Tenancy from "../src/Tenancy.ts";
import type * as Repository from "../src/Repository.ts";
import type * as Testing from "../src/Testing.ts";

/** A test entity's id. */
export const WidgetId = Id.make("WidgetId");

/** A test entity's id. */
export type WidgetId = typeof WidgetId.Type;

/** A test entity with a field of every key kind. */
export class Widget extends Schema.Class<Widget, { readonly brand: unique symbol }>("test/Widget")({
  id: WidgetId,
  name: Schema.String,
  sku: Schema.String,
  price: Schema.BigDecimal,
  weight: Schema.Finite,
  active: Schema.Boolean,
  launchedAt: Schema.DateTimeUtc,
  note: Schema.OptionFromNullOr(Schema.String),
  audit: Audit.AuditFields,
}) {}

/** The widget with other audit fields. */
export const withAudit = (widget: Widget, audit: Audit.AuditFields): Widget =>
  new Widget({ ...Struct.omit(widget, ["audit"]), audit });

/** The widget as an effect-domain aggregate. */
export const WidgetEntity = Entity.make("Widget", Widget);

/** An in-memory widget repository. */
export class Widgets extends Context.Service<Widgets, Repository.Port<Widget, WidgetId>>()(
  "test/Widgets",
) {}

/** Widgets over `Memory`, searchable by name and SKU. */
export const widgetsLayer: Layer.Layer<Widgets> = Layer.effect(
  Widgets,
  Effect.map(Memory.makeStore<WidgetId, Widget>(), (store) =>
    Memory.repository(store, WidgetEntity, { searchable: ["name", "sku"] }),
  ),
);

/** The audit fields of a row made at time zero by `"fixture"`. */
export const audit = new Audit.AuditFields({
  createdAt: DateTime.makeUnsafe(0),
  createdBy: "fixture",
  updatedAt: DateTime.makeUnsafe(0),
  updatedBy: "fixture",
  version: 1,
  archivedAt: Option.none(),
});

/** A widget with the given fields, at version 1. */
export const widget = (
  id: number,
  fields: Partial<Omit<ConstructorParameters<typeof Widget>[0], "id">> = {},
): Widget =>
  new Widget({
    name: `Widget ${id}`,
    sku: `W-${id}`,
    price: BigDecimal.fromNumberUnsafe(id),
    weight: id,
    active: true,
    launchedAt: DateTime.makeUnsafe(id * 1000),
    note: Option.none(),
    audit,
    ...fields,
    id: WidgetId.make(`00000000-0000-7000-8000-${id.toString(16).padStart(12, "0")}`),
  });

/** The contract subject for a widget port. */
export const widgetSubject = <R>(
  repository: Effect.Effect<Repository.Port<Widget, WidgetId>, never, R>,
): Testing.Subject<WidgetId, Widget, R | Id.IdGenerator | Actor.CurrentActor> => ({
  repository,
  make: Effect.gen(function* () {
    const id = yield* Id.generate(WidgetId);
    const created = yield* Audit.created;

    return new Widget({ ...Struct.omit(widget(1), ["id", "audit"]), id, audit: created });
  }),
  change: (entity) => new Widget({ ...Struct.omit(entity, ["name"]), name: `${entity.name}!` }),
});

/** An in-memory event log: the second store a unit-of-work command writes. */
export class Outbox extends Context.Service<Outbox, Memory.Log<string>>()("test/Outbox") {}

/** An empty outbox. */
export const outboxLayer: Layer.Layer<Outbox> = Layer.effect(Outbox, Memory.makeLog<string>());

/** The unit-of-work contract subject for a widget port, recording into the {@link Outbox}. */
export const widgetWorkSubject = <R>(
  repository: Effect.Effect<Repository.Port<Widget, WidgetId>, never, R>,
): Testing.UnitOfWorkSubject<
  WidgetId,
  Widget,
  R | Outbox | Id.IdGenerator | Actor.CurrentActor | Tenancy.TenantContext
> => ({
  ...widgetSubject(repository),
  record: Effect.flatMap(Effect.service(Outbox), (outbox) =>
    Memory.append(outbox, "widget.changed"),
  ),
  recorded: Effect.flatMap(Effect.service(Outbox), (outbox) =>
    Effect.map(Memory.entries(outbox), (entries) => entries.length),
  ),
});
