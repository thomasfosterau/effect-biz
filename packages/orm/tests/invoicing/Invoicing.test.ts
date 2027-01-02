/** Integration: stored invoices, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { invoicingSuite } from "./suite.ts";

invoicingSuite(sqlite);
invoicingSuite(batch);
