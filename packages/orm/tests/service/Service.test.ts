import { batch, sqlite } from "../databases.ts";
import { repositorySuite } from "./repositorySuite.ts";
import { storesIn } from "./sql.ts";
import { ticketsSuite } from "./ticketsSuite.ts";

ticketsSuite({ ...sqlite, stores: storesIn(sqlite.database) });
ticketsSuite({ ...batch, stores: storesIn(batch.database) });
repositorySuite({ ...sqlite, stores: storesIn(sqlite.database) });
repositorySuite({ ...batch, stores: storesIn(batch.database) });
