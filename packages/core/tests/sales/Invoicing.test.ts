import { invoicingSuite } from "./invoicingSuite.ts";
import { followingSuite, returnsSuite } from "./returnsSuite.ts";
import { memory } from "./suites.ts";

invoicingSuite(memory);
returnsSuite(memory);
followingSuite(memory);
