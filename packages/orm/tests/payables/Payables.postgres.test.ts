/** Integration: stored payables, on Postgres. */
import { postgres } from "../databases.ts";
import { payablesSuite } from "./suite.ts";

payablesSuite(postgres);
