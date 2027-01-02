/** Integration: stored bills, over the services they ask, on Postgres. */
import { postgres } from "../databases.ts";
import { ledgerLinkSuite } from "./ledgerSuite.ts";
import { billsSuite } from "./suite.ts";

billsSuite(postgres);
ledgerLinkSuite(postgres);
