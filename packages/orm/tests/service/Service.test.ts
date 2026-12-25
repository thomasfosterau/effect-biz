import { repositorySuite } from "./repositorySuite.ts";
import { batch, sqlite, storesIn } from "./sql.ts";
import { ticketsSuite } from "./ticketsSuite.ts";

ticketsSuite({ name: "on SQLite", stores: storesIn(sqlite) });
ticketsSuite({ name: "on D1's batch commit", stores: storesIn(batch) });
repositorySuite({ name: "on SQLite", stores: storesIn(sqlite) });
repositorySuite({ name: "on D1's batch commit", stores: storesIn(batch) });
