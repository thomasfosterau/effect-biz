import { batch, sqlite } from "../databases.ts";
import { everySuite, storesIn } from "./sql.ts";

everySuite({ ...sqlite, stores: storesIn(sqlite.database) });
everySuite({ ...batch, stores: storesIn(batch.database) });
