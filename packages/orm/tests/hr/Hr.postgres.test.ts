/** Integration: employees, departments and positions, on Postgres. */
import { postgres } from "../databases.ts";
import { hrSuite } from "./suite.ts";

hrSuite(postgres);
