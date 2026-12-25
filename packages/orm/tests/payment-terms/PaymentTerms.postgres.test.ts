/** Integration: stored payment terms, on Postgres. */
import { postgres } from "../databases.ts";
import { paymentTermsSuite } from "./suite.ts";

paymentTermsSuite(postgres);
