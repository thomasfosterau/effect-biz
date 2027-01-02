/** Integration: stored import jobs, on Postgres. */
import { postgres } from "../databases.ts";
import { importsSuite } from "./suite.ts";

importsSuite(postgres);
