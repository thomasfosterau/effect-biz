import { layer } from "@effect/vitest";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import * as WaitingPostings from "../../src/ledger/WaitingPostings.ts";
import { day, host, inCompany } from "./fixtures.ts";

const Issued = DomainEvent.make(
  "test.invoice.issued",
  Schema.Struct({ date: CalendarDate.CalendarDate }),
);
/** The same event from before it had a day, which nothing can read now. */
const Dateless = DomainEvent.make("test.invoice.issued", Schema.Struct({}));

const poster = {
  name: "test.post-invoices",
  events: [WaitingPostings.posted(Issued, ({ payload }) => Option.some(payload.date))],
};

/** Posts every invoice but the second. */
const posting = Subscriber.make(poster.name, [Issued], ({ aggregate }) =>
  aggregate.id === "2" ? Effect.fail(new BizError.Unavailable({ service: "Ledger" })) : Effect.void,
);

const issue = (id: string, date: string) =>
  UnitOfWork.transaction(
    EventRecorder.record(
      Issued.of({ aggregate: { kind: "Invoice", id, version: 1 }, payload: { date: day(date) } }),
    ),
  );

const waitingTo = (to: string) =>
  WaitingPostings.WaitingPostings.use((waiting) => waiting.list(day(to))).pipe(
    Effect.map(
      Array.map(
        ({ source, isDeadLettered }) => `${source.entityId}${isDeadLettered ? " dead" : ""}`,
      ),
    ),
  );

const services = WaitingPostings.layer([poster]).pipe(
  Layer.provideMerge(Layer.merge(host, Subscriber.layerInboxMemory)),
);

layer(services, { buildPerTest: true })("What waits to be posted", (it) => {
  it.effect("is what the current company's subscribers have not handled, for days up to one", () =>
    inCompany(
      Effect.gen(function* () {
        yield* issue("1", "2026-01-05");
        yield* issue("2", "2026-01-31");
        yield* issue("3", "2026-02-01");
        yield* inCompany(issue("4", "2026-01-05"));
        expect(yield* waitingTo("2026-01-31")).toEqual(["1", "2"]);
        const dispatcher = yield* Dispatcher.make([yield* posting], { maxAttempts: 1 });
        yield* dispatcher.drain;
        expect(yield* waitingTo("2026-02-28")).toEqual(["2 dead"]);
      }),
    ),
  );

  it.effect("has what cannot be read, whatever the day", () =>
    inCompany(
      Effect.gen(function* () {
        yield* UnitOfWork.transaction(
          EventRecorder.record(
            Dateless.of({ aggregate: { kind: "Invoice", id: "1", version: 1 }, payload: {} }),
          ),
        );
        expect(yield* waitingTo("2020-01-31")).toEqual(["1"]);
      }),
    ),
  );
});
