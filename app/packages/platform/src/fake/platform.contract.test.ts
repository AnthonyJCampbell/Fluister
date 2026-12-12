// The shared Platform contract suite against the fake Platform (SLICES S3 "Done when").
import { platformSuite } from '@fluister/core/contracts/suites/index';
import { describe, it } from 'vitest';
import { createFakePlatform } from './index';

describe('fake Platform (windows)', () => {
  platformSuite({ describe, it }, () => createFakePlatform());
});

describe('fake Platform (mac, no key-up)', () => {
  platformSuite({ describe, it }, () => createFakePlatform({ os: 'mac', keyUp: false }));
});
