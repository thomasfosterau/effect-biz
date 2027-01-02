import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Suite from "../../../core/tests/workflow/processSuite.ts";
import { sqlite } from "../databases.ts";
import * as Sql from "./sql.ts";

const live = { buildPerTest: true, excludeTestServices: true };

layer(Sql.processesIn(sqlite.database), live)("process managers on SQLite", (test) => {
  const suite = { engine: Sql.engine, guard: () => Effect.void };
  Suite.cases(test, suite);
  Suite.durableCases(test, suite);
});
