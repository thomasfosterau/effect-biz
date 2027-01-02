import { batch, sqlite } from "../databases.ts";
import { queuesSuite } from "./queuesSuite.ts";
import { repositorySuite } from "./repositorySuite.ts";
import { responsesSuite } from "./responsesSuite.ts";
import { storesIn } from "./sql.ts";
import { targetsSuite } from "./targetsSuite.ts";
import { ticketsSuite } from "./ticketsSuite.ts";

ticketsSuite({ ...sqlite, stores: storesIn(sqlite.database) });
ticketsSuite({ ...batch, stores: storesIn(batch.database) });
repositorySuite({ ...sqlite, stores: storesIn(sqlite.database) });
repositorySuite({ ...batch, stores: storesIn(batch.database) });
queuesSuite({ ...sqlite, stores: storesIn(sqlite.database) });
queuesSuite({ ...batch, stores: storesIn(batch.database) });
targetsSuite({ ...sqlite, stores: storesIn(sqlite.database) });
targetsSuite({ ...batch, stores: storesIn(batch.database) });
responsesSuite({ ...sqlite, stores: storesIn(sqlite.database) });
responsesSuite({ ...batch, stores: storesIn(batch.database) });
