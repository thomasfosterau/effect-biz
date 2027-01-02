import { postgres } from "../databases.ts";
import { everySuite, storesIn } from "./sql.ts";

everySuite({ ...postgres, stores: storesIn(postgres.database) });
