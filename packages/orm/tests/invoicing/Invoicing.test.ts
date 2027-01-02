/** Integration: stored invoices, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { ledgerLinkSuite } from "./ledgerSuite.ts";
import { invoicingSuite } from "./suite.ts";

invoicingSuite(sqlite);
invoicingSuite(batch);
ledgerLinkSuite(sqlite);
ledgerLinkSuite(batch);
