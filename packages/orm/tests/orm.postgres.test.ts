import { postgres } from "./databases.ts";
import { suites } from "./suite.ts";

suites(postgres);
