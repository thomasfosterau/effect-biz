/** Integration: stored point of sale, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { posSuite } from "./suite.ts";
import { valuesSuite } from "./valuesSuite.ts";

posSuite(sqlite);
valuesSuite(sqlite);
posSuite(batch);
valuesSuite(batch);
