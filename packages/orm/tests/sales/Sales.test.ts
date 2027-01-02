import { batch, sqlite } from "../databases.ts";
import { everySuite, storesIn } from "./sql.ts";

everySuite({ name: sqlite.name, stores: storesIn(sqlite.database) });
everySuite({ name: batch.name, stores: storesIn(batch.database) });
