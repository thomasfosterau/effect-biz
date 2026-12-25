/** Integration: stored payment terms, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { paymentTermsSuite } from "./suite.ts";

paymentTermsSuite(sqlite);
paymentTermsSuite(batch);
