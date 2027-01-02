/** Integration: the work of stored orders over stored inventory, on Postgres. */
import { postgres } from "../databases.ts";
import { workDoneSuite } from "./workDoneSuite.ts";

workDoneSuite(postgres);
