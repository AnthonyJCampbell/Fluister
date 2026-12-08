// lint-as: packages/desktop/src/main/fixture.ts
// expect: fluister/no-crash-reporter=3
import { crashReporter } from 'electron';
import * as electron from 'electron';

crashReporter.start({ uploadToServer: false });
electron['crashReporter'].start({ uploadToServer: false });
