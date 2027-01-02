/** Integration: stored bills of materials, on Postgres. */
import { postgres } from "../databases.ts";
import { manufacturingSuite } from "./suite.ts";

manufacturingSuite(postgres);
