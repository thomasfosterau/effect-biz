import { hostOver } from "../../../core/tests/purchasing/Api.fixtures.ts";
import { servicesOver } from "./fixtures.ts";
import { sqlite } from "../databases.ts";
import { storesIn } from "./sql.ts";

export { clients, signIn, user } from "../../../core/tests/purchasing/Api.fixtures.ts";

/** Purchasing over both surfaces, on SQLite. */
export const host = hostOver(servicesOver(storesIn(sqlite.database)));
