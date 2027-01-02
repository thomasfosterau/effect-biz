import { postgres } from "../databases.ts";
import { queuesSuite } from "./queuesSuite.ts";
import { repositorySuite } from "./repositorySuite.ts";
import { storesIn } from "./sql.ts";
import { ticketsSuite } from "./ticketsSuite.ts";

ticketsSuite({ ...postgres, stores: storesIn(postgres.database) });
repositorySuite({ ...postgres, stores: storesIn(postgres.database) });
queuesSuite({ ...postgres, stores: storesIn(postgres.database) });
