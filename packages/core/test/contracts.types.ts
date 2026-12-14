// Compile-time contract fixtures (CAP-12, AD-1, AD-7). This file is part of
// tsconfig.test.json; type-only imports include these otherwise-excluded fixtures
// in the normal typecheck without loading them in the runtime test suite.
import type {} from "./fixtures/ports/good.ts";
import type {} from "./fixtures/ports/bad.ts";
import type {} from "./fixtures/plain-data/good.ts";
import type {} from "./fixtures/plain-data/bad.ts";