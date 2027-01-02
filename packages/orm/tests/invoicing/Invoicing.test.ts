/** Integration: stored invoices and credit notes, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { creditNoteSuite } from "./creditSuite.ts";
import { ledgerLinkSuite } from "./ledgerSuite.ts";
import { returnsLinkSuite } from "./returnsSuite.ts";
import { salesLinkSuite } from "./salesSuite.ts";
import { invoicingSuite } from "./suite.ts";

invoicingSuite(sqlite);
creditNoteSuite(sqlite);
invoicingSuite(batch);
creditNoteSuite(batch);
ledgerLinkSuite(sqlite);
ledgerLinkSuite(batch);
salesLinkSuite(sqlite);
returnsLinkSuite(sqlite);
salesLinkSuite(batch);
returnsLinkSuite(batch);
