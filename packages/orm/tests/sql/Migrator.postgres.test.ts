import { migratorSuite } from "./migratorSuite.ts";
import * as Postgres from "./postgres.ts";

migratorSuite({
  name: "Postgres",
  database: Postgres.freshServices,
  guard: Postgres.guard,
});
