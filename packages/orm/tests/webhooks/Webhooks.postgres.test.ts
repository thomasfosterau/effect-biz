/** Integration: stored webhook endpoints, on Postgres. */
import { postgres } from "../databases.ts";
import { webhooksSuite } from "./suite.ts";

webhooksSuite(postgres);
