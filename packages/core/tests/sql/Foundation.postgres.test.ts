import { foundationSuite } from "./foundationSuite.ts";
import * as Postgres from "./postgres.ts";

foundationSuite({
  name: "Postgres",
  database: Postgres.freshServices,
  guard: Postgres.guard,
});
