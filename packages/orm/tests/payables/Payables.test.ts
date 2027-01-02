/** Integration: stored payables, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { payablesSuite } from "./suite.ts";

payablesSuite(sqlite);
payablesSuite(batch);
