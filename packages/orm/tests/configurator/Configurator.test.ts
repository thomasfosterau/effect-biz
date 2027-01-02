/** Integration: stored configurable products, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { configuratorSuite } from "./suite.ts";

configuratorSuite(sqlite);
configuratorSuite(batch);
