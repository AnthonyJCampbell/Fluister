// Diagnostic: is this process inside a Windows job object, and with which limits?
// Explains renderer crashes when the spike is started from a process tree launched through WMI.
import koffi from 'koffi';

const k32 = koffi.load('kernel32.dll');
const GetCurrentProcess = k32.func('intptr_t __stdcall GetCurrentProcess()');
const IsProcessInJob = k32.func('bool __stdcall IsProcessInJob(intptr_t proc, intptr_t job, _Out_ int *result)');
const Query = k32.func('bool __stdcall QueryInformationJobObject(intptr_t job, int cls, _Out_ uint8_t *info, uint32_t len, _Out_ uint32_t *ret)');

const inJob = [0];
IsProcessInJob(GetCurrentProcess(), 0, inJob);
const out = { inJob: inJob[0] !== 0 };
if (out.inJob) {
  // JOBOBJECT_EXTENDED_LIMIT_INFORMATION (x64) = 144 bytes
  const buf = Buffer.alloc(144);
  const ret = [0];
  if (Query(0, 9, buf, buf.length, ret)) {
    const flags = buf.readUInt32LE(16);
    out.limitFlags = '0x' + flags.toString(16);
    out.activeProcessLimit = buf.readUInt32LE(32);
    out.processMemoryLimitMB = Number(buf.readBigUInt64LE(112)) / 1048576;
    out.jobMemoryLimitMB = Number(buf.readBigUInt64LE(120)) / 1048576;
    out.breakawayOk = (flags & 0x800) !== 0;
    out.silentBreakawayOk = (flags & 0x1000) !== 0;
    out.dieOnUnhandledException = (flags & 0x400) !== 0;
    out.processMemoryLimitOn = (flags & 0x100) !== 0;
    out.jobMemoryLimitOn = (flags & 0x200) !== 0;
  } else out.queryFailed = true;
}
console.log(JSON.stringify(out));
