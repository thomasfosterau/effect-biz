/** Integration: stored planning runs over stored inventory, on Postgres. */
import { postgres } from "../databases.ts";
import { planningSuite } from "./planningSuite.ts";

planningSuite(postgres);
