import { hostOver } from "../../../core/tests/crm/Api.fixtures.ts";
import { servicesOver } from "./fixtures.ts";
import { sqlite } from "../databases.ts";
import { storesIn } from "./sql.ts";

export { clients, form, sendRpc, signIn, user } from "../../../core/tests/crm/Api.fixtures.ts";

/** The CRM's services over both surfaces, on SQLite. */
export const host = hostOver(servicesOver(storesIn(sqlite.database)));
