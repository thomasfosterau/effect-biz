import { uniqueSuite } from "./sqlSuite.ts";
import { sqlite } from "./stores.ts";
import { suites } from "./suites.ts";

suites(sqlite);
uniqueSuite(sqlite);
