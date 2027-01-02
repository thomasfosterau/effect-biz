/** Integration: the reports of inventory, on each database. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Report from "@thomasfosterau/effect-biz/Report";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as SqlStockReports from "../../src/inventory/StockReports.ts";
import type { Database, On } from "../databases.ts";
import {
  amountOf,
  as,
  day,
  handleAll,
  inCompany,
  inside,
  issue,
  newProduct,
  newShelf,
  newWarehouse,
  post,
  quantity,
  receive,
  refusalOf,
  servicesOver,
} from "./fixtures.ts";
import { storesIn } from "./sql.ts";

const reportsOver = <E>(database: Layer.Layer<Database, E>) =>
  StockReports.layer.pipe(
    Layer.provideMerge(SqlStockReports.layer),
    Layer.provideMerge(
      servicesOver(
        storesIn(database, [SqlStockReports.module]),
        undefined,
        [StockReports.actions],
        [
          Auth.Policy.permit({
            id: "system-stock-read",
            principal: Auth.Policy.eq(Auth.System.ref(StockReports.NAME)),
            action: Auth.Policy.eq(Auth.Entity.ref("Action", Stock.actions.action("read"))),
          }),
        ],
      ),
    ),
  );

const deliver = Effect.flatMap(StockReports.projectMovements, handleAll);

type Asked<
  K extends Report.DimensionOf<StockReports.Movements>,
  L extends Report.MeasureOf<StockReports.Movements>,
> = Omit<Report.Request<StockReports.Movements, K, L>, "companyId">;

const ask = Effect.fnUntraced(function* <
  const K extends Report.DimensionOf<StockReports.Movements>,
  const L extends Report.MeasureOf<StockReports.Movements>,
>(request: Asked<K, L>) {
  const { movements } = yield* StockReports.StockReports;
  return yield* movements({ companyId: yield* Tenancy.currentCompany, ...request });
});

/** The rows of an answer, each as its values: `"1970-01-01 10"`. */
const shown = <
  const K extends Report.DimensionOf<StockReports.Movements>,
  const L extends Report.MeasureOf<StockReports.Movements>,
>(
  request: Asked<K, L>,
) =>
  Effect.map(ask(request), ({ items }) =>
    Array.map(items, (row) => {
      const values: Readonly<Record<string, string | number | BigDecimal.BigDecimal>> = row;
      return Array.join(
        Array.map([...request.dimensions, ...request.measures], (name) =>
          BigDecimal.isBigDecimal(values[name])
            ? amountOf({ amount: values[name] })
            : String(values[name]),
        ),
        " ",
      );
    }),
  );

/** What the reports of inventory must do, whatever the database. */
export const stockReportsSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(reportsOver(database), { buildPerTest: true })(`the reports of stock, ${name}`, (it) => {
    it.effect("add up what moved, by what is asked for", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { sydney, mug } = yield* newShelf();
        const perth = yield* newWarehouse("PER");
        yield* receive(sydney, mug, "10");
        // Within a warehouse nothing comes in or goes out.
        yield* post("transfer", [
          {
            ...mug,
            quantity: quantity("1"),
            from: inside(sydney),
            to: inside(sydney, "receiving"),
          },
        ]);
        yield* TestClock.adjust("31 days");
        yield* issue(sydney, mug, "3");
        yield* post("transfer", [
          { ...mug, quantity: quantity("2"), from: inside(sydney), to: inside(perth) },
        ]);
        yield* deliver;

        expect(
          yield* shown({
            dimensions: ["month", "kind", "variantId"],
            measures: ["in", "out", "moves"],
            in: { variantId: [mug.variantId] },
          }),
        ).toEqual([
          `1970-01 receipt ${mug.variantId} 10 0 1`,
          `1970-02 issue ${mug.variantId} 0 3 1`,
          `1970-02 transfer ${mug.variantId} 2 2 2`,
        ]);
        const onHand = (lte: string) =>
          Effect.map(
            ask({
              dimensions: ["variantId", "warehouseId"],
              measures: ["change"],
              range: { day: { lte: day(lte) } },
            }),
            ({ items }) =>
              Array.map(items, ({ warehouseId, change }) => [
                warehouseId === sydney.id ? "SYD" : "PER",
                amountOf({ amount: change }),
              ]),
          );
        expect(yield* onHand("1970-01-31")).toEqual([["SYD", "10"]]);
        expect(yield* onHand("1970-02-28")).toEqual(
          expect.arrayContaining([
            ["SYD", "5"],
            ["PER", "2"],
          ]),
        );
        expect(yield* shown({ dimensions: [], measures: ["moves"] })).toEqual(["4"]);
      }).pipe(inCompany),
    );

    it.effect("come to the same when they are written again", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { sydney, mug } = yield* newShelf();
        const wine = yield* newProduct("Wine");
        yield* receive(sydney, mug, "10");
        yield* deliver;
        yield* receive(sydney, wine, "2");
        const everything = shown({
          dimensions: ["day", "kind", "variantId", "warehouseId"],
          measures: ["in", "out", "change", "moves"],
        });
        const rebuild = Effect.flatMap(Tenancy.currentCompany, StockReports.rebuildMovements);
        expect(yield* everything).toHaveLength(1);
        expect(yield* rebuild).toBe(2);
        const rebuilt = yield* everything;
        expect(rebuilt).toHaveLength(2);
        yield* deliver;
        expect(yield* everything).toEqual(rebuilt);
        expect(yield* rebuild).toBe(2);
        expect(yield* everything).toEqual(rebuilt);
      }).pipe(inCompany),
    );

    it.effect("are of one company, for those who may read them", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { sydney, mug } = yield* newShelf();
        yield* receive(sydney, mug, "10");
        yield* deliver;
        const moves = shown({ dimensions: [], measures: ["moves"] });
        expect(yield* moves).toEqual(["1"]);
        yield* inCompany(
          Effect.gen(function* () {
            expect(yield* moves).toEqual(["0"]);
          }),
        );
        expect(yield* refusalOf(as("lee")(moves))).toBe("Forbidden");
        expect(yield* refusalOf(ask({ dimensions: ["day"], measures: ["in"] }))).toBe(
          "ValidationError",
        );
      }).pipe(inCompany),
    );
  });
