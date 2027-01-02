/** Integration: stored import jobs, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { catalogueSuite } from "./catalogueSuite.ts";
import { partiesSuite } from "./partiesSuite.ts";
import { openingSuite } from "./openingSuite.ts";
import { openOrdersSuite } from "./openOrdersSuite.ts";
import { peopleSuite } from "./peopleSuite.ts";
import { importsSuite } from "./suite.ts";

importsSuite(sqlite);
importsSuite(batch);
openingSuite(sqlite);
openOrdersSuite(sqlite);
peopleSuite(sqlite);
openingSuite(batch);
openOrdersSuite(batch);
peopleSuite(batch);
partiesSuite(sqlite);
partiesSuite(batch);
catalogueSuite(sqlite);
catalogueSuite(batch);
