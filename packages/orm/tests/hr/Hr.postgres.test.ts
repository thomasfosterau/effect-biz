/** Integration: employees, departments and positions, contracts and checklists, on Postgres. */
import { postgres } from "../databases.ts";
import { checklistSuite } from "./checklistSuite.ts";
import { contractSuite } from "./contractSuite.ts";
import { leaveRequestSuite } from "./leaveRequestSuite.ts";
import { leaveSuite } from "./leaveSuite.ts";
import { hrSuite } from "./suite.ts";

hrSuite(postgres);
contractSuite(postgres);
checklistSuite(postgres);
leaveSuite(postgres);
leaveRequestSuite(postgres);
