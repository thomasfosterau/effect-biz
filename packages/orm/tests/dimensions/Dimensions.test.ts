/** Integration: stored dimensions, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { dimensionsSuite } from "./suite.ts";

dimensionsSuite(sqlite);
dimensionsSuite(batch);
