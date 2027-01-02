/** Integration: stored import jobs, on Postgres. */
import { postgres } from "../databases.ts";
import { peopleSuite } from "./peopleSuite.ts";
import { importsSuite } from "./suite.ts";

importsSuite(postgres);
peopleSuite(postgres);
