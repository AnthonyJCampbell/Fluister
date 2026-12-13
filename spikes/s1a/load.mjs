// node load.mjs [label] [--seconds 30]: background load before/after a bench command.
// Total CPU % averaged over the window, free RAM in GB, and the top 5 processes by CPU time used in the window.
// Appends a line to results/load.jsonl.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { RESULTS_DIR } from './lib/paths.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { seconds: { type: 'string', default: '30' } } });
const seconds = Number(values.seconds);
const ps = `
$a = Get-Process | Select-Object Id, ProcessName, CPU
$c = (Get-Counter '\\Processor(_Total)\\% Processor Time' -SampleInterval 1 -MaxSamples ${seconds}).CounterSamples | Measure-Object CookedValue -Average
$b = Get-Process | Select-Object Id, ProcessName, CPU
$top = foreach ($p in $b) { $o = $a | Where-Object Id -eq $p.Id; if ($o -and $p.CPU) { [pscustomobject]@{ name = $p.ProcessName; cpuSec = [math]::Round($p.CPU - $o.CPU, 1) } } }
$free = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1MB
[pscustomobject]@{ cpuPercent = [math]::Round($c.Average, 1); freeGb = [math]::Round($free, 1); top = @($top | Sort-Object cpuSec -Descending | Select-Object -First 5) } | ConvertTo-Json -Compress -Depth 3
`;
const out = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }));
const line = { ts: new Date().toISOString(), label: positionals[0] ?? null, seconds, ...out };
mkdirSync(RESULTS_DIR, { recursive: true });
appendFileSync(join(RESULTS_DIR, 'load.jsonl'), `${JSON.stringify(line)}\n`);
console.log(JSON.stringify(line));
