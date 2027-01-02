import { hostOver } from "../../../core/tests/service/Api.fixtures.ts";
import { servicesOver } from "./fixtures.ts";
import { sqlite } from "../databases.ts";
import { storesIn } from "./sql.ts";

export {
  clients,
  form,
  sendRpc,
  signIn,
  signInUnnamed,
  user,
} from "../../../core/tests/service/Api.fixtures.ts";

/** The ticket services over both surfaces, on SQLite. */
export const host = hostOver(servicesOver(storesIn(sqlite.database)));
