/** Integration: stored exchange rates, and what pricing makes of them, on Postgres. */
import { postgres } from "../databases.ts";
import { exchangeRatesSuite } from "./suite.ts";

exchangeRatesSuite(postgres);
