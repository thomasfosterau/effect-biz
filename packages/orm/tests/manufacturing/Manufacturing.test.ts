/** Integration: stored bills of materials, routings and work centres, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { routingSuite } from "./routingSuite.ts";
import { manufacturingSuite } from "./suite.ts";

manufacturingSuite(sqlite);
manufacturingSuite(batch);
routingSuite(sqlite);
routingSuite(batch);
