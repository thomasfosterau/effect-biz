import { hostOver } from "../../../core/tests/catalogue/Api.fixtures.ts";
import { servicesOver } from "./fixtures.ts";
import { sqlite } from "../databases.ts";
import { storesIn } from "./sql.ts";

export { clients, sendRpc, signIn, user } from "../../../core/tests/catalogue/Api.fixtures.ts";

/** The catalogue over both surfaces, on SQLite. */
export const host = hostOver(servicesOver(storesIn(sqlite.database)));
