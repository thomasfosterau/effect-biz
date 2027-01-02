/** Integration: employees, departments and positions, and contracts, on Postgres. */
import { postgres } from "../databases.ts";
import { contractSuite } from "./contractSuite.ts";
import { hrSuite } from "./suite.ts";

hrSuite(postgres);
contractSuite(postgres);
