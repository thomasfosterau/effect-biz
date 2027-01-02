/** Integration: stored pay calendars, pay items and pay setups, on Postgres. */
import { postgres } from "../databases.ts";
import { paySetupSuite } from "./setupSuite.ts";
import { payrollSuite } from "./suite.ts";

payrollSuite(postgres);
paySetupSuite(postgres);
