/** Integration: stored assets, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { acquisitionsSuite } from "./acquisitionsSuite.ts";
import { assetsSuite } from "./suite.ts";

assetsSuite(sqlite);
assetsSuite(batch);
acquisitionsSuite(sqlite);
acquisitionsSuite(batch);
