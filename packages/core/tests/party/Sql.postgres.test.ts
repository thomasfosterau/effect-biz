import { uniqueSuite } from "./sqlSuite.ts";
import { postgres } from "./stores.ts";
import { suites } from "./suites.ts";

suites(postgres);
uniqueSuite(postgres);
