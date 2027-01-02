/** Integration: stored planning runs over stored inventory, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { planningSuite } from "./planningSuite.ts";

planningSuite(sqlite);
planningSuite(batch);
