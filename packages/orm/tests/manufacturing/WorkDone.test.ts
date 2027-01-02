/** Integration: the work of stored orders over stored inventory, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { workDoneSuite } from "./workDoneSuite.ts";

workDoneSuite(sqlite);
workDoneSuite(batch);
