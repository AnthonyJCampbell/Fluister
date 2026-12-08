// Facts about the machine during a run: other agents share this laptop, so every result says how busy it was,
// and a GPU candidate must show that the GPU actually did something.
import { spawn } from 'node:child_process';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

const cpuTimes = () =>
  os.cpus().reduce((a, { times: t }) => ({ idle: a.idle + t.idle, all: a.all + t.user + t.nice + t.sys + t.irq + t.idle }), { idle: 0, all: 0 });

/** CPU use of everything else (percent) over `ms`, and free memory. Call before starting an engine. */
export async function hostState(ms = 3000) {
  const before = cpuTimes();
  await sleep(ms);
  const after = cpuTimes();
  return {
    at: new Date().toISOString(),
    otherCpuPercent: Math.round(100 * (1 - (after.idle - before.idle) / (after.all - before.all))),
    freeMemoryMb: Math.round(os.freemem() / 1048576),
  };
}

/**
 * GPU time one process has used, in seconds, polled until stop() is called. 0 means it never touched the GPU.
 * Reads the raw cumulative running time (100 ns units): the cooked percentage returns values far above 100.
 * The CIM class names are not translated on a non-English Windows (Get-Counter's are).
 */
export function watchGpu(pid) {
  const script = `while ($true) {
    $v = Get-CimInstance Win32_PerfRawData_GPUPerformanceCounters_GPUEngine -Filter "Name LIKE 'pid_${Number(pid)}[_]%'" |
      Measure-Object RunningTime -Sum
    [Console]::Out.WriteLine([long]$v.Sum)
    Start-Sleep -Milliseconds 300
  }`;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['ignore', 'pipe', 'ignore'] });
  let max = 0;
  let samples = 0;
  child.stdout.on('data', (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (!/^\d+$/.test(line)) continue;
      samples++;
      max = Math.max(max, Number(line));
    }
  });
  return {
    stop() {
      child.kill();
      return { gpuSeconds: samples ? Math.round(max / 1e6) / 10 : null, samples };
    },
  };
}
