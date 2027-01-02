/** Integration: what stored orders cost, over stored inventory and a ledger, on Postgres. */
import { postgres } from "../databases.ts";
import { workOrderCostSuite } from "./workOrderCostSuite.ts";

workOrderCostSuite(postgres);
