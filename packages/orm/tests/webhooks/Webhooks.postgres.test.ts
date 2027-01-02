/** Integration: stored webhook endpoints, on Postgres. */
import { postgres } from "../databases.ts";
import { deliveriesSuite } from "./deliveriesSuite.ts";
import { webhooksSuite } from "./suite.ts";

webhooksSuite(postgres);
deliveriesSuite(postgres);
