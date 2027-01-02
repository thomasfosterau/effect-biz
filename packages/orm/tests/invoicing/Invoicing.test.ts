/** Integration: stored invoices and credit notes, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { creditNoteSuite } from "./creditSuite.ts";
import { ledgerLinkSuite } from "./ledgerSuite.ts";
import { invoicingSuite } from "./suite.ts";

invoicingSuite(sqlite);
creditNoteSuite(sqlite);
invoicingSuite(batch);
creditNoteSuite(batch);
ledgerLinkSuite(sqlite);
ledgerLinkSuite(batch);
