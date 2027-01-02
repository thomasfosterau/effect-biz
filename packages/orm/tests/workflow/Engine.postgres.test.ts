import { layer } from "@effect/vitest";
import * as Layer from "effect/Layer";
import * as Suite from "../../../core/tests/workflow/engineSuite.ts";
import { guard, postgres } from "./postgres.ts";
import * as Sql from "./sql.ts";

const services = Sql.stores.pipe(Layer.provideMerge(postgres));

layer(services, { buildPerTest: true, excludeTestServices: true })("on Postgres", (test) => {
  const suite = { engine: Sql.engine, guard };
  Suite.cases(test, suite);
  Suite.durableCases(test, suite);
});
