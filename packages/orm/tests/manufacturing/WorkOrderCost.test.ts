/** Integration: what stored orders cost, over stored inventory and a ledger, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { workOrderCostSuite } from "./workOrderCostSuite.ts";

workOrderCostSuite(sqlite);
workOrderCostSuite(batch);
