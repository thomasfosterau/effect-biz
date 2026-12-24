import { quotationsSuite } from "./quotationsSuite.ts";
import { receivingSuite } from "./receivingSuite.ts";
import { replenishmentSuite } from "./replenishmentSuite.ts";
import { memory } from "./suites.ts";

quotationsSuite(memory);
receivingSuite(memory);
replenishmentSuite(memory);
