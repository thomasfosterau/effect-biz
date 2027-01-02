import { batch, sqlite } from "../databases.ts";
import { dailyJournalsSuite } from "./dailyJournalsSuite.ts";

dailyJournalsSuite(sqlite);
dailyJournalsSuite(batch);
