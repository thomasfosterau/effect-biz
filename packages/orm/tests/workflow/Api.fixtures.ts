import { hostOver } from "../../../core/tests/workflow/Api.fixtures.ts";
import { sqlite } from "../databases.ts";
import { servicesOver } from "./approvalFixtures.ts";
import { storesIn } from "./sql.ts";

export { clients, sendRpc, signIn } from "../../../core/tests/workflow/Api.fixtures.ts";

/** The approvals over both surfaces, on SQLite. */
export const host = hostOver(servicesOver(storesIn(sqlite.database)));
