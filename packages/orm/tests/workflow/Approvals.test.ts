import { batch, sqlite } from "../databases.ts";
import { approvalsSuite } from "./approvalsSuite.ts";
import * as Sql from "./sql.ts";

approvalsSuite({ name: sqlite.name, stores: Sql.storesIn(sqlite.database) });
approvalsSuite({ name: batch.name, stores: Sql.storesIn(batch.database) });
