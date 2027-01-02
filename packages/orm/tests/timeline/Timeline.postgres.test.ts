import { postgres } from "../databases.ts";
import { timelineSuite } from "./suite.ts";

timelineSuite(postgres);
