import { layer } from "@effect/vitest";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import * as JournalRecorder from "../../src/ledger/JournalRecorder.ts";
import * as Periods from "../../src/ledger/Periods.ts";
import { between, day, host, inCompany, newAccount, newChart, Waiting } from "./fixtures.ts";
import { layerMemory } from "./provider.ts";

const waitsFor = (entityId: string, date: Option.Option<string>, isDeadLettered = false) => ({
  subscriber: "invoices.ledger",
  event: "invoice.issued",
  source: { entityKind: "Invoice", entityId },
  date: Option.map(date, day),
  isDeadLettered,
});

const refusalOf = <A, R>(call: Effect.Effect<A, BizError.BizError, R>) =>
  Effect.map(Effect.flip(call), (error) =>
    "code" in error
      ? { code: error.code, ...Option.getOrElse(error.details, () => ({})) }
      : { code: error._tag },
  );

layer(layerMemory().pipe(Layer.provideMerge(host)), { buildPerTest: true })("Periods", (it) => {
  it.effect("does not close, lock or end the year while something is still to be posted", () =>
    Effect.gen(function* () {
      const periods = yield* Periods.Periods;
      const waiting = yield* Waiting;
      yield* Ref.set(waiting, [
        waitsFor("1", Option.some("2026-01-31")),
        waitsFor("2", Option.none(), true),
        waitsFor("3", Option.some("2026-02-01")),
      ]);
      const [to, endsOn] = [day("2026-01-31"), day("2026-06-30")];
      expect(yield* refusalOf(periods.close({ to }))).toEqual({
        code: "ledger.postings-waiting",
        count: "2",
        postings: "Invoice/1 (invoices.ledger); Invoice/2 (invoices.ledger, dead-lettered)",
      });
      const codes = Effect.map(
        Effect.all([refusalOf(periods.lock({ to })), refusalOf(periods.closeYear({ endsOn }))], {
          concurrency: 1,
        }),
        Array.map(({ code }) => code),
      );
      expect(yield* codes).toEqual(["ledger.postings-waiting", "ledger.postings-waiting"]);
      expect((yield* periods.books).closedTo).toEqual(Option.none());
      expect(yield* periods.waiting({ to })).toHaveLength(2);
      yield* Ref.set(waiting, [waitsFor("3", Option.some("2026-02-01"))]);
      expect((yield* periods.close({ to })).closedTo).toEqual(Option.some(to));
    }).pipe(inCompany),
  );

  it.effect("keeps profit and loss only in an equity account that takes postings", () =>
    Effect.gen(function* () {
      const periods = yield* Periods.Periods;
      const { sales } = yield* newChart();
      const group = yield* newAccount("4", "equity", { isGroup: true });
      const codes = yield* Effect.forEach(
        [sales, group],
        ({ id }) => refusalOf(periods.configure({ retainedEarningsId: id })),
        { concurrency: 1 },
      );
      expect(Array.map(codes, ({ code }) => code)).toEqual([
        "ledger.not-equity",
        "ledger.account-is-group",
      ]);
    }).pipe(inCompany),
  );

  it.effect("keeps the keys of the ledger's own journals from modules", () =>
    Effect.gen(function* () {
      const recorder = yield* JournalRecorder.JournalRecorder;
      const { bank, sales } = yield* newChart();
      const date = day("2026-01-05");
      const calls = [
        recorder.record({
          key: "ledger/closes/2026-06-30",
          date,
          description: "Not the ledger",
          lines: between(bank, sales, "1"),
        }),
        recorder.retract({ key: "undo", retracts: "ledger/closes/2026-06-30", date }),
      ];
      const codes = yield* Effect.forEach(calls, refusalOf, { concurrency: 1 });
      expect(Array.map(codes, ({ code }) => code)).toEqual(["ValidationError", "ValidationError"]);
    }).pipe(inCompany),
  );
});
