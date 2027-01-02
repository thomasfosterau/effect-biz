import { postgres } from "../databases.ts";
import { dailyJournalsSuite } from "./dailyJournalsSuite.ts";

dailyJournalsSuite(postgres);
