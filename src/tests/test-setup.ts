import { afterAll, afterEach } from "bun:test";

import { closeTestContexts, removeFixtures } from "./fixtures.ts";

afterEach(closeTestContexts);
afterAll(removeFixtures);
