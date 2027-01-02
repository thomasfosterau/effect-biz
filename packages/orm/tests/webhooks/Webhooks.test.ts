/** Integration: stored webhook endpoints, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { deliveriesSuite } from "./deliveriesSuite.ts";
import { webhooksSuite } from "./suite.ts";

webhooksSuite(sqlite);
deliveriesSuite(sqlite);
webhooksSuite(batch);
deliveriesSuite(batch);
