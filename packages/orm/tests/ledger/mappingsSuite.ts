import * as AccountMappingEvent from "@thomasfosterau/effect-biz/ledger/AccountMappingEvent";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Array from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Statement from "effect/sql/Statement";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import { inCompany, newChart, takings } from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

/** Runs `command`, with `other` in full just before the second time it reads the mapping. */
const afterFirstRead = <A, E, R, B, E2, R2>(
  command: Effect.Effect<A, E, R>,
  other: Effect.Effect<B, E2, R2>,
) =>
  Effect.gen(function* () {
    const reads = yield* Ref.make(0);
    const reached = yield* Deferred.make<void>();
    // A fiber of its own, so that it doesn't join the command's transaction.
    const between = yield* Effect.forkChild(Effect.andThen(Deferred.await(reached), other));
    const interrupting: Statement.Transformer = (statement) =>
      Effect.gen(function* () {
        const [sql] = statement.compile();
        if (!/^SELECT .*ledger_account_mappings/is.test(sql)) return statement;
        if ((yield* Ref.updateAndGet(reads, (count) => count + 1)) === 2) {
          yield* Deferred.succeed(reached, undefined);
          yield* Fiber.await(between);
        }

        return statement;
      });
    yield* Effect.provideService(command, Statement.CurrentTransformer, interrupting);
    yield* Fiber.join(between);
  });

/** Cases of the account mapping that only a store with transactions has. */
export const mappingsSuite = <E>(storage: Storage<E>): void =>
  suite("The account mapping", storage, (test) => {
    test("records what changed, and nothing when nothing did", () =>
      Effect.gen(function* () {
        const mappings = yield* AccountMappings.AccountMappings;
        const outbox = yield* Outbox.Outbox;
        const { sales } = yield* newChart();
        const [rule, other] = [
          { purpose: takings, when: {}, accountId: sales.id },
          { purpose: takings, when: { department: "bar" }, accountId: sales.id },
        ];
        const first = yield* mappings.set({ rules: [rule, other] });
        const again = yield* mappings.set({ rules: [rule, other] });
        expect(again).toEqual(first);
        yield* mappings.remove({ rules: [other] });
        const changes = yield* outbox.undelivered([
          { name: "test", types: [AccountMappingEvent.Changed.type] },
        ]);
        expect(Array.map(changes, ({ envelope }) => envelope.payload)).toMatchObject([
          { set: [rule, other], removed: [] },
          { set: [], removed: [other] },
        ]);
      }));

    test("is one company's, and loses nothing that is set at once", () =>
      Effect.gen(function* () {
        const mappings = yield* AccountMappings.AccountMappings;
        const { sales } = yield* newChart();
        const set = (department: string) =>
          mappings.set({
            rules: [{ purpose: takings, when: { department }, accountId: sales.id }],
          });
        yield* TestClock.withLive(
          Effect.all([set("bar"), set("kitchen"), set("cellar")], { concurrency: "unbounded" }),
        );
        yield* inCompany(
          Effect.gen(function* () {
            expect((yield* mappings.mapping).rules).toEqual([]);
          }),
        );
        expect((yield* mappings.mapping).rules).toHaveLength(3);
      }));

    test("decides again on what another change stored between its reads", () =>
      Effect.gen(function* () {
        const mappings = yield* AccountMappings.AccountMappings;
        const { sales } = yield* newChart();
        const set = (department: string) =>
          mappings.set({
            rules: [{ purpose: takings, when: { department }, accountId: sales.id }],
          });
        // The first of these inserts the company's row, and the second updates it.
        yield* TestClock.withLive(afterFirstRead(set("bar"), set("kitchen")));
        yield* TestClock.withLive(afterFirstRead(set("cellar"), set("garden")));
        expect((yield* mappings.mapping).rules).toHaveLength(4);
      }));
  });
