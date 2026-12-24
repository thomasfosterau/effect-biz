import { batch, everySuite, sqlite, storesIn } from "./sql.ts";

everySuite({ name: "on SQLite", stores: storesIn(sqlite) });
everySuite({ name: "on D1's batch commit", stores: storesIn(batch) });
