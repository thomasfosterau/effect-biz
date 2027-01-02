import { postgres } from "../databases.ts";
import { everySuite } from "./suites.ts";

everySuite(postgres);
