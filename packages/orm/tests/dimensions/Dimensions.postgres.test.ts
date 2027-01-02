/** Integration: stored dimensions, on Postgres. */
import { postgres } from "../databases.ts";
import { dimensionsSuite } from "./suite.ts";

dimensionsSuite(postgres);
