import { hostOver } from "../../../core/tests/sales/Api.fixtures.ts";
import { servicesOver } from "./fixtures.ts";
import { sqlite } from "../databases.ts";
import { storesIn } from "./sql.ts";

export { clients, sendRpc, signIn, user } from "../../../core/tests/sales/Api.fixtures.ts";

/** Sales over both surfaces, on SQLite. */
export const host = hostOver(servicesOver(storesIn(sqlite.database)));
