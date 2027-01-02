/** Integration: employees, departments and positions, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { hrSuite } from "./suite.ts";

hrSuite(sqlite);
hrSuite(batch);
