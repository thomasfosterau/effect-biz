/** Integration: stored assets, on Postgres. */
import { postgres } from "../databases.ts";
import { acquisitionsSuite } from "./acquisitionsSuite.ts";
import { assetsSuite } from "./suite.ts";

assetsSuite(postgres);
acquisitionsSuite(postgres);
