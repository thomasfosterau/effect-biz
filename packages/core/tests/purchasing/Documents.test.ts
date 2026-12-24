import { ordersSuite } from "./ordersSuite.ts";
import { requisitionsSuite } from "./requisitionsSuite.ts";
import { memory } from "./suites.ts";

requisitionsSuite(memory);
ordersSuite(memory);
