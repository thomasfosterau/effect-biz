import { uniqueSuite } from "./sqlSuite.ts";
import { d1 } from "./stores.ts";
import { suites } from "./suites.ts";

suites(d1);
uniqueSuite(d1);
