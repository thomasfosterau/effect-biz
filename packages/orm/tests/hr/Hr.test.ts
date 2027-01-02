/** Integration: employees, departments and positions, and contracts, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { contractSuite } from "./contractSuite.ts";
import { hrSuite } from "./suite.ts";

hrSuite(sqlite);
hrSuite(batch);
contractSuite(sqlite);
contractSuite(batch);
