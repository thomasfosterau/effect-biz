/** Integration: stored import jobs, on Postgres. */
import { postgres } from "../databases.ts";
import { catalogueSuite } from "./catalogueSuite.ts";
import { partiesSuite } from "./partiesSuite.ts";
import { openingSuite } from "./openingSuite.ts";
import { openOrdersSuite } from "./openOrdersSuite.ts";
import { peopleSuite } from "./peopleSuite.ts";
import { importsSuite } from "./suite.ts";

importsSuite(postgres);
openingSuite(postgres);
openOrdersSuite(postgres);
peopleSuite(postgres);
partiesSuite(postgres);
catalogueSuite(postgres);
