/** Integration: stored receivables, on Postgres. */
import { postgres } from "../databases.ts";
import { receivablesSuite } from "./suite.ts";

receivablesSuite(postgres);
