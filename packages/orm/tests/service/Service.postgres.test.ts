import { postgres } from "../databases.ts";
import { queuesSuite } from "./queuesSuite.ts";
import { repositorySuite } from "./repositorySuite.ts";
import { responsesSuite } from "./responsesSuite.ts";
import { salesSuite } from "./salesSuite.ts";
import { storesIn } from "./sql.ts";
import { targetsSuite } from "./targetsSuite.ts";
import { ticketsSuite } from "./ticketsSuite.ts";

ticketsSuite({ ...postgres, stores: storesIn(postgres.database) });
repositorySuite({ ...postgres, stores: storesIn(postgres.database) });
queuesSuite({ ...postgres, stores: storesIn(postgres.database) });
targetsSuite({ ...postgres, stores: storesIn(postgres.database) });
responsesSuite({ ...postgres, stores: storesIn(postgres.database) });
salesSuite(postgres);
