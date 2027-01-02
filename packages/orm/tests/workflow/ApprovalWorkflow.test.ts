import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { sqlite } from "../databases.ts";
import { servicesOver } from "./approvalFixtures.ts";
import * as Suite from "./approvalWorkflowSuite.ts";
import * as Sql from "./sql.ts";

const live = { buildPerTest: true, excludeTestServices: true };

layer(servicesOver(Sql.storesIn(sqlite.database)), live)(
  "the approval workflow on SQLite",
  (test) => {
    const suite = { engine: Sql.engine, guard: () => Effect.void };
    Suite.cases(test, suite);
    Suite.durableCases(test, suite);
  },
);
