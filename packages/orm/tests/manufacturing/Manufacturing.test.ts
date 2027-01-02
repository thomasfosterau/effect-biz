/** Integration: stored bills of materials, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { manufacturingSuite } from "./suite.ts";

manufacturingSuite(sqlite);
manufacturingSuite(batch);
