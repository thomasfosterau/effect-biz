/** Integration: stored invoices and credit notes, on Postgres. */
import { postgres } from "../databases.ts";
import { creditNoteSuite } from "./creditSuite.ts";
import { ledgerLinkSuite } from "./ledgerSuite.ts";
import { returnsLinkSuite } from "./returnsSuite.ts";
import { salesLinkSuite } from "./salesSuite.ts";
import { invoicingSuite } from "./suite.ts";

invoicingSuite(postgres);
creditNoteSuite(postgres);
ledgerLinkSuite(postgres);
salesLinkSuite(postgres);
returnsLinkSuite(postgres);
