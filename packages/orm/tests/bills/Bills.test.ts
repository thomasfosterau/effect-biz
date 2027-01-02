/** Integration: stored bills, over the services they ask, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { ledgerLinkSuite } from "./ledgerSuite.ts";
import { billsSuite } from "./suite.ts";

billsSuite(sqlite);
ledgerLinkSuite(sqlite);
billsSuite(batch);
ledgerLinkSuite(batch);
