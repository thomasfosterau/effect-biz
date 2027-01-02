/** Integration: stored assets, on Postgres. */
import { postgres } from "../databases.ts";
import { assetsSuite } from "./suite.ts";

assetsSuite(postgres);
