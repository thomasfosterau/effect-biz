/** Integration: stored work orders over stored inventory, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { workOrdersSuite } from "./workOrdersSuite.ts";

workOrdersSuite(sqlite);
workOrdersSuite(batch);
