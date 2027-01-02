/** Integration: stored pay calendars, pay items and pay setups, on SQLite and D1's batch commit. */
import { sqlite, batch } from "../databases.ts";
import { paySetupSuite } from "./setupSuite.ts";
import { payrollSuite } from "./suite.ts";

payrollSuite(sqlite);
paySetupSuite(sqlite);
payrollSuite(batch);
paySetupSuite(batch);
