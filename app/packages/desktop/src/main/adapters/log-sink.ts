// The real log sink: fluister.log in the logs folder (app.getPath('logs')), rotated by core's RotatingLogWriter.
import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { RotatingLogWriter, type LogFiles, type LogSink } from '@fluister/core/log/index';

export function nodeLogFiles(dir: string): LogFiles {
  return {
    async append(path, data) {
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, path), data);
    },
    async size(path) {
      try {
        return (await stat(join(dir, path))).size;
      } catch {
        return null;
      }
    },
    remove: (path) => rm(join(dir, path), { force: true }),
    rename: (from, to) => rename(join(dir, from), join(dir, to)),
  };
}

export function createLogSink(logsDir: string): LogSink {
  const writer = new RotatingLogWriter(nodeLogFiles(logsDir));
  return { write: (l) => writer.write(l), flush: () => writer.flush() };
}
