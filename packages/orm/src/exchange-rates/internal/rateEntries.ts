/** What `RateEntries` does, over its table. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as Currency from "@thomasfosterau/effect-biz/Currency";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as RateEntry from "@thomasfosterau/effect-biz/exchange-rates/RateEntry";
import * as RateEntryEvent from "@thomasfosterau/effect-biz/exchange-rates/RateEntryEvent";
import type * as RateEntries from "@thomasfosterau/effect-biz/exchange-rates/RateEntries";
import * as Id from "@thomasfosterau/effect-biz/Id";
import { documents, everyPage, happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Repository from "../../Repository.js";
import { tables } from "./tables.js";

/** What `RateEntries` calls, and what answers core's port. */
export const rateEntries = Effect.fnUntraced(function* () {
  const repository = yield* Repository.make({
    table: (yield* tables).entries,
    entity: Entity.make(RateEntry.ENTITY, RateEntry.RateEntry),
    filterable: { from: "text", to: "text", on: "text", source: "text", sequence: "number" },
  });
  const ids = yield* Id.IdGenerator;
  const unitOfWork = yield* UnitOfWork.UnitOfWork;
  const store = documents(RateEntry.ENTITY, repository, yield* EventRecorder.EventRecorder);

  /** Adds a rate after the entries there are for its currencies and day. */
  const add = Effect.fnUntraced(function* (
    entries: ReadonlyArray<RateEntry.RateEntry>,
    { from, to, rate, on, source }: ExchangeRate.ExchangeRate,
  ) {
    const next = new RateEntry.RateEntry({
      id: yield* Effect.provideService(Id.generate(RateEntry.RateEntryId), Id.IdGenerator, ids),
      from,
      to,
      rate,
      on,
      source,
      sequence: RateEntry.nextSequence(entries, { from, to, on }),
      audit: yield* Audit.created,
    });
    return yield* store.insert({
      next,
      events: [happened(RateEntryEvent.Entered, RateEntryEvent.payloadOf(next))],
    });
  });

  /** The entry that counts on a day for one direction of a pair. */
  const lastBy = (
    from: Currency.CurrencyCode,
    to: Currency.CurrencyCode,
    on: CalendarDate.CalendarDate,
  ) =>
    Effect.map(
      repository.find(
        {
          eq: { from, to },
          range: { on: { lte: on } },
          sort: [
            { field: "on", direction: "desc" },
            { field: "sequence", direction: "desc" },
          ],
        },
        { limit: 1 },
      ),
      ({ items }) => Array.map(items, RateEntry.rateOf),
    ).pipe(Effect.catchTag("ValidationError", Effect.die));

  const rate = Effect.fnUntraced(function* (request: ExchangeRate.Request) {
    const { from, to, on } = request;
    const rates = yield* Effect.all([lastBy(from, to, on), lastBy(to, from, on)], {
      concurrency: 1,
    });
    return yield* Effect.fromResult(ExchangeRate.answer(Array.flatten(rates), request));
  });

  const implementation: RateEntries.Implementation = {
    get: (id) => repository.get(id),
    find: (query, request) => repository.find(query, request),
    enter: (given) =>
      UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const { from, to, on } = given;
          const { items } = yield* repository.find(
            { eq: { from, to, on }, sort: [{ field: "sequence", direction: "desc" }] },
            { limit: 1 },
          );
          return yield* add(items, given);
        }),
      ),
    record: (published) =>
      UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const days = Array.dedupe(Array.map(published, ({ on }) => on));
          const before = yield* everyPage((request) =>
            repository.find({ in: { on: days } }, request),
          );
          const entered = yield* Effect.reduce(
            RateEntry.unsaid(before, published),
            (): ReadonlyArray<RateEntry.RateEntry> => [],
            (added, each) =>
              Effect.map(add([...before, ...added], each), (entry) => Array.append(added, entry)),
          );

          return { entered, unchanged: published.length - entered.length };
        }),
      ),
    rate,
  };
  return { implementation, port: ExchangeRate.ExchangeRates.of({ rate }) };
});
