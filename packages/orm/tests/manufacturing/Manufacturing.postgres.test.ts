/** Integration: stored bills of materials, routings and work centres, on Postgres. */
import { postgres } from "../databases.ts";
import { routingSuite } from "./routingSuite.ts";
import { manufacturingSuite } from "./suite.ts";

manufacturingSuite(postgres);
routingSuite(postgres);
