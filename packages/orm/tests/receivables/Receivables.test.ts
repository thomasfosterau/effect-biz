/** Integration: stored receivables, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { receivablesSuite } from "./suite.ts";

receivablesSuite(sqlite);
receivablesSuite(batch);
