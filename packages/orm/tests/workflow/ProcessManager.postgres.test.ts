import { layer } from "@effect/vitest";
import * as Suite from "../../../core/tests/workflow/processSuite.ts";
import { guard, postgres } from "./postgres.ts";
import * as Sql from "./sql.ts";

const live = { buildPerTest: true, excludeTestServices: true };

layer(Sql.processesIn(postgres), live)("process managers on Postgres", (test) => {
  const suite = { engine: Sql.engine, guard };
  Suite.cases(test, suite);
  Suite.durableCases(test, suite);
});
