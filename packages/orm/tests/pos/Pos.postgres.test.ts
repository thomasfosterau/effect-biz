/** Integration: stored point of sale, on Postgres. */
import { postgres } from "../databases.ts";
import { posSuite } from "./suite.ts";
import { valuesSuite } from "./valuesSuite.ts";

posSuite(postgres);
valuesSuite(postgres);
