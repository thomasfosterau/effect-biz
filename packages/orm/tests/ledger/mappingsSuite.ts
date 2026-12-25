import * as AccountMappingEvent from "@thomasfosterau/effect-biz/ledger/AccountMappingEvent";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import { inCompany, newChart, takings } from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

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
        expect(Arr.map(changes, ({ envelope }) => envelope.payload)).toMatchObject([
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
  });
