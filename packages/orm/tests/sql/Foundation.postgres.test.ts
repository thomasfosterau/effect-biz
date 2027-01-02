import { postgres } from "../databases.ts";
import { foundationSuite } from "./foundationSuite.ts";

foundationSuite(postgres);
