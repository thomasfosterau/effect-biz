/** How a provider's commands change what they store, over an in-memory repository. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { TestClock } from "effect/testing";
import * as Actor from "../src/Actor.ts";
import * as DomainEvent from "../src/DomainEvent.ts";
import * as EventRecorder from "../src/EventRecorder.ts";
import * as Page from "../src/Page.ts";
import * as Tenancy from "../src/Tenancy.ts";
import { guarded } from "../src/internal/crud.ts";
import * as Provider from "../src/ProviderInternal.ts";
import { eventsLayer, tenant } from "./events.fixtures.ts";
import { type Widget, type WidgetId, Widgets, widget, widgetsLayer } from "./fixtures.ts";

const Named = Schema.Struct({ name: Schema.String });
const eventOf = (what: string) => DomainEvent.make(`test.widget.${what}`, Named);
const events = {
  Created: eventOf("created"),
  Updated: eventOf("updated"),
  Archived: eventOf("archived"),
  Restored: eventOf("restored"),
};

/** The commands of widgets, and the events they record: `"updated 2"` for the version stored. */
const makeCommands = Effect.fnUntraced(function* () {
  const repository = yield* Widgets;
  const recorded = yield* Ref.make<ReadonlyArray<string>>([]);
  const inner = yield* EventRecorder.EventRecorder;
  const recorder = EventRecorder.EventRecorder.of({
    record: (event) =>
      Effect.tap(inner.record(event), () =>
        Ref.update(
          recorded,
          Array.append(`${event.type.slice("test.widget.".length)} ${event.aggregate.version}`),
        ),
      ),
  });
  const tools = { ...(yield* Provider.lifecycleTools), recorder };

  return {
    recorded: Ref.get(recorded),
    store: Provider.documents<Widget, WidgetId>("Widget", repository, recorder),
    ...Provider.lifecycle<Widget, WidgetId, typeof Named.Type>(tools, {
      entity: "Widget",
      repository,
      events,
      payload: ({ name }) => ({ name }),
    }),
  };
});

const services = Layer.merge(widgetsLayer, eventsLayer);

const asHost = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(
    Effect.provideService(Actor.CurrentActor, Actor.system("test")),
    Tenancy.withTenant(tenant),
  );

const renamed = (name: string) => (current: Widget) =>
  Effect.succeed(widget(1, { ...Provider.fieldsOf(current), name }));

layer(services)("the commands of a plain entity", (it) => {
  it.effect("record an event at each version, and none when nothing changes", () =>
    Effect.gen(function* () {
      const { change, insert, archive, restore, get, recorded, transact } = yield* makeCommands();
      const { id } = yield* transact(insert(widget(1)));
      yield* change(id, Option.some(1), renamed("Mug"));
      yield* change(id, Option.none(), renamed("Mug"));
      const stale = yield* Effect.flip(change(id, Option.some(1), renamed("Cup")));
      expect(stale).toMatchObject({ _tag: "ConcurrencyConflict", expected: 1, actual: 2 });
      yield* archive(id);
      yield* restore(id, 3);

      expect((yield* get(id)).name).toBe("Mug");
      expect(yield* recorded).toEqual(["created 1", "updated 2", "archived 3", "restored 4"]);
    }).pipe(asHost),
  );
});

layer(services)("the documents of a kind", (it) => {
  it.effect("are stored with the events of a decision, at the version they are stored at", () =>
    Effect.gen(function* () {
      const { store, transact, recorded } = yield* makeCommands();
      const { Created, Updated } = events;
      const first = widget(1);
      const stored = yield* transact(
        store.insert({ next: first, events: [Provider.happened(Created, { name: "Widget 1" })] }),
      );
      const changed = [Provider.happened(Updated, { name: "Mug" })];
      yield* transact(store.save(stored, { next: stored, events: changed }));
      const next = yield* renamed("Mug")(stored);
      yield* transact(store.save(stored, { next, events: changed }));

      expect((yield* store.load(first.id, 2)).name).toBe("Mug");
      expect(yield* Effect.flip(store.load(first.id, 1))).toMatchObject({
        _tag: "ConcurrencyConflict",
        actual: 2,
      });
      expect(yield* recorded).toEqual(["created 1", "updated 2"]);
    }).pipe(asHost),
  );
});

layer(services)("the methods of a plain entity's service", (it) => {
  it.effect("ask for permission before they call the provider", () =>
    Effect.gen(function* () {
      const provider = yield* makeCommands();
      const asked = yield* Ref.make<ReadonlyArray<string>>([]);
      const service = guarded<Widget, WidgetId, Parameters<typeof provider.find>[0]>(
        "Widgets",
        (verb, id) => Ref.update(asked, Array.append(`${verb} ${id === "*" ? id : "one"}`)),
        provider,
      );
      const { id } = yield* provider.transact(provider.insert(widget(1)));
      yield* service.get(id);
      expect((yield* service.find({})).items).toHaveLength(1);
      yield* service.archive(id);
      yield* service.restore(id);
      expect(yield* Ref.get(asked)).toEqual(["read one", "list *", "archive one", "restore one"]);
    }).pipe(asHost, Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "ana"))),
  );
});

layer(Layer.empty)("what commands are written with", (it) => {
  it.effect("reads every page, in order", () =>
    Effect.gen(function* () {
      const pages = [
        ["a", "b"],
        ["c", "d"],
        ["e", "f"],
      ];
      const read = ({ cursor }: Page.Request) => {
        const at = Number(cursor ?? "0");
        return Effect.succeed({
          items: pages[at] ?? [],
          nextCursor: at < 2 ? Option.some(Page.Cursor.make(String(at + 1))) : Option.none(),
        });
      };
      expect(yield* Provider.everyPage(read)).toEqual(["a", "b", "c", "d", "e", "f"]);
    }),
  );

  it.effect("tells the date by the company's time zone, which must be one", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-07-01T15:00:00Z")));
      expect(yield* Provider.todayAt({ timeZone: "Australia/Sydney" })).toBe("2026-07-02");
      expect(yield* Provider.todayAt({ timeZone: "UTC" })).toBe("2026-07-01");
      expect(yield* Effect.flip(Provider.todayAt({ timeZone: "Mars/Olympus" }))).toMatchObject({
        code: "core.unknown-time-zone",
      });
    }),
  );

  it.effect("refuses what a document's status does not allow", () =>
    Effect.gen(function* () {
      const order = { id: "1", status: "sent" };
      yield* Provider.expecting("Order", order, ["draft", "sent"], "cancel");
      expect(
        yield* Effect.flip(Provider.expecting("Order", order, ["draft"], "edit")),
      ).toMatchObject({ _tag: "InvalidTransition", from: "sent", command: "edit" });
    }),
  );
});
