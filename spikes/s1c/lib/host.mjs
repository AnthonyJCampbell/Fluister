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
 * Highest "GPU Engine" utilisation of one process, polled until stop() is called.
 * Uses the CIM class, whose names are not translated on a non-English Windows (Get-Counter's are).
 */
export function watchGpu(pid) {
  const script = `while ($true) {
    $v = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -Filter "Name LIKE 'pid_${Number(pid)}[_]%'" |
      Measure-Object UtilizationPercentage -Maximum
    [Console]::Out.WriteLine([int]$v.Maximum)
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
      return { maxGpuPercent: samples ? max : null, samples };
    },
  };
}
