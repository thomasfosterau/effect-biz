/** Integration: stored webhook endpoints, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { webhooksSuite } from "./suite.ts";

webhooksSuite(sqlite);
webhooksSuite(batch);
