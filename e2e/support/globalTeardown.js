import { globalTeardown } from "./testEnvironment.js";

// ============================================================
// PLAYWRIGHT GLOBAL TEARDOWN
// ============================================================
//
// Playwright calls the DEFAULT export of the file named by
// `globalTeardown`, so this thin module exists to give the
// teardown its own entry point while the setup and teardown stay
// in one file - they share the process state (the scratch
// database name and the backend handle) and splitting them would
// mean inventing a place to keep it.
//
// Node runs globalSetup and globalTeardown in the SAME process,
// so the module-level state in testEnvironment.js is shared
// between them. That is the mechanism this relies on; if
// Playwright ever isolates them, the drop would silently stop
// happening, which is why the teardown logs the database it
// dropped rather than succeeding quietly.

export default globalTeardown;
