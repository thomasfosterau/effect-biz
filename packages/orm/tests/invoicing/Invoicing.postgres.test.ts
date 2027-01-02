/** Integration: stored invoices, on Postgres. */
import { postgres } from "../databases.ts";
import { ledgerLinkSuite } from "./ledgerSuite.ts";
import { invoicingSuite } from "./suite.ts";

invoicingSuite(postgres);
ledgerLinkSuite(postgres);
