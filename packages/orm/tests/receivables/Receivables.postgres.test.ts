/** Integration: stored receivables, on Postgres. */
import { postgres } from "../databases.ts";
import { ledgerLinkSuite } from "./ledgerSuite.ts";
import { paymentSuite } from "./paymentSuite.ts";
import { salesLinkSuite } from "./salesSuite.ts";
import { receivablesSuite } from "./suite.ts";

receivablesSuite(postgres);
paymentSuite(postgres);
ledgerLinkSuite(postgres);
salesLinkSuite(postgres);
