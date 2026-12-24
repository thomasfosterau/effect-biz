import { layer } from "@effect/vitest";
import { servicesOver } from "./approvalFixtures.ts";
import { approvalsSuite } from "./approvalsSuite.ts";
import * as Suite from "./approvalWorkflowSuite.ts";
import { guard, postgres } from "./postgres.ts";
import * as Sql from "./sql.ts";

const stores = Sql.approvalStores(postgres);

approvalsSuite({ name: "on Postgres", stores, guard });

layer(servicesOver(stores), { buildPerTest: true, excludeTestServices: true })(
  "the approval workflow on Postgres",
  (test) => {
    const suite = { engine: Sql.engine, guard };
    Suite.cases(test, suite);
    Suite.durableCases(test, suite);
  },
);
