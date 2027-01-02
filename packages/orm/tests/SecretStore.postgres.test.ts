/** Integration: the store of secrets, on Postgres. */
import { postgres } from "./databases.ts";
import { secretStoreSuite } from "./secretStoreSuite.ts";

secretStoreSuite(postgres);
