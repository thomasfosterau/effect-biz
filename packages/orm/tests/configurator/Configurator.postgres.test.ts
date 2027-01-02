/** Integration: stored configurable products, on Postgres. */
import { postgres } from "../databases.ts";
import { configuratorSuite } from "./suite.ts";

configuratorSuite(postgres);
