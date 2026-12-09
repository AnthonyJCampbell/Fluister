// SPEC §3.7, §8.4: a script reads the fuses of the packaged executable (the build:dir output).
import { existsSync } from 'node:fs';
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import { beforeAll, describe, expect, it } from 'vitest';
import { packagedExePath } from '../../test-support/paths';

const exe = packagedExePath();

describe('fuses of the packaged app', () => {
  let wire: Awaited<ReturnType<typeof getCurrentFuseWire>>;

  beforeAll(async () => {
    if (!existsSync(exe)) throw new Error(`no packaged app at ${exe}: run npm run build:dir first`);
    wire = await getCurrentFuseWire(exe);
  });

  it.each([
    ['RunAsNode', FuseV1Options.RunAsNode],
    ['EnableNodeOptionsEnvironmentVariable', FuseV1Options.EnableNodeOptionsEnvironmentVariable],
    ['EnableNodeCliInspectArguments', FuseV1Options.EnableNodeCliInspectArguments],
    ['GrantFileProtocolExtraPrivileges', FuseV1Options.GrantFileProtocolExtraPrivileges],
  ])('%s is off', (_name, fuse) => {
    expect(wire[fuse]).toBe(FuseState.DISABLE);
  });

  it.each([
    ['EnableEmbeddedAsarIntegrityValidation', FuseV1Options.EnableEmbeddedAsarIntegrityValidation],
    ['OnlyLoadAppFromAsar', FuseV1Options.OnlyLoadAppFromAsar],
  ])('%s is on', (_name, fuse) => {
    expect(wire[fuse]).toBe(FuseState.ENABLE);
  });
});
