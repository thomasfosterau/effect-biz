/** Integration: stored exchange rates, and what pricing makes of them, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { exchangeRatesSuite } from "./suite.ts";

exchangeRatesSuite(sqlite);
exchangeRatesSuite(batch);
