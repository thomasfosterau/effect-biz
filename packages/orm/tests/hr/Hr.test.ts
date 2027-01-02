/** Integration: employees, departments and positions, contracts and checklists, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { checklistSuite } from "./checklistSuite.ts";
import { contractSuite } from "./contractSuite.ts";
import { leaveRequestSuite } from "./leaveRequestSuite.ts";
import { leaveSuite } from "./leaveSuite.ts";
import { hrSuite } from "./suite.ts";

hrSuite(sqlite);
hrSuite(batch);
contractSuite(sqlite);
contractSuite(batch);
checklistSuite(sqlite);
checklistSuite(batch);
leaveSuite(sqlite);
leaveSuite(batch);
leaveRequestSuite(sqlite);
leaveRequestSuite(batch);
