import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { expect } from "vite-plus/test";
import { conditions, when } from "../../src/sql/internal/conditions.ts";
import * as Testing from "../../src/sql/Testing.ts";

/** Three orders: what each is for, who asked, and the products in its lines. */
const setUp = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE orders (id TEXT PRIMARY KEY, buyer TEXT, tags TEXT, item_lines TEXT)`;
  yield* sql`INSERT INTO orders ${sql.insert([
    {
      id: "a",
      buyer: `{"party":{"id":"p1"}}`,
      tags: `["x","y"]`,
      item_lines: `[{"product":"q1"}]`,
    },
    { id: "b", buyer: `{"party":{"id":"p2"}}`, tags: `["z"]`, item_lines: `[{"kit":{"id":"q2"}}]` },
    { id: "c", buyer: `{}`, tags: `[]`, item_lines: `[]` },
  ])}`;
}).pipe(Effect.orDie);

layer(Testing.layerSqlite)("conditions on JSON columns", (it) => {
  it.effect("find the rows with any of the ids", () =>
    Effect.gen(function* () {
      yield* setUp;
      const { sql, inside, insideAny, among, listed } = yield* conditions;
      const found = (condition: Statement.Fragment) =>
        Effect.map(
          sql<{ readonly id: string }>`SELECT id FROM orders WHERE ${condition} ORDER BY id`,
          (rows) => rows.map(({ id }) => id).join(""),
        );
      const inLines = (ids: ReadonlyArray<string>) =>
        insideAny("item_lines", [["product"], ["kit", "id"]], ids);
      const answers = yield* Effect.forEach(
        [
          among("id", ["a", "c", "nobody"]),
          among("id", []),
          inside("buyer", ["party", "id"], ["p2", "p3"]),
          listed("tags", ["y", "z"]),
          listed("tags", ["it's"]),
          inLines(["q2"]),
          inLines(["q1", "q2"]),
        ],
        found,
        { concurrency: 1 },
      );
      expect(answers).toEqual(["ac", "", "b", "ab", "", "b", "ab"]);
      expect(when(Option.none(), (ids) => among("id", ids))).toEqual([]);
      expect(when(Option.some(["a"]), (ids) => among("id", ids))).toHaveLength(1);
    }),
  );
});
