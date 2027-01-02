/** Integration: stored work orders over stored inventory, on Postgres. */
import { postgres } from "../databases.ts";
import { workOrdersSuite } from "./workOrdersSuite.ts";

workOrdersSuite(postgres);
