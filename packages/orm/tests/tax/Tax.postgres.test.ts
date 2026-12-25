/** Integration: stored tax codes and settings, on Postgres. */
import { postgres } from "../databases.ts";
import { taxSuite } from "./suite.ts";

taxSuite(postgres);
