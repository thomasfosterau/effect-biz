/** Integration: stored receivables, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { ledgerLinkSuite } from "./ledgerSuite.ts";
import { paymentSuite } from "./paymentSuite.ts";
import { salesLinkSuite } from "./salesSuite.ts";
import { receivablesSuite } from "./suite.ts";

receivablesSuite(sqlite);
paymentSuite(sqlite);
ledgerLinkSuite(sqlite);
salesLinkSuite(sqlite);
receivablesSuite(batch);
paymentSuite(batch);
ledgerLinkSuite(batch);
salesLinkSuite(batch);
