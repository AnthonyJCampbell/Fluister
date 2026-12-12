// lint-as: e2e/fixture.e2e.ts
// expect: fluister/no-crash-reporter=1
// Banned everywhere, tests included (SPEC §2.8).
const { app } = require('electron');
app.crashReporter?.start();
