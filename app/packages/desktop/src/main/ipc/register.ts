// Registers a domain's IPC handlers in main (SPEC §3.3, §3.7): every handler first checks that the sender is one of
// our windows on app://fluister/, then validates the payload with the channel's zod schema; invoke answers are
// validated too. Pure: ipcMain and the sender check are injected (S16 passes ipcMain and windows.isOurSender).
// Errors thrown here carry fixed text only (rule §2.1): never the payload, never zod's message.
import type { z } from 'zod';
import type { ChannelMap, EventChannel, InvokeChannel, SendChannel } from '../../shared/ipc/channel';

/** The part of an Electron IPC event the checks need. */
export interface IpcEventLike {
  sender: unknown;
  senderFrame?: { url: string } | null;
}

/** The part of ipcMain this file uses. */
export interface IpcMainLike {
  handle(channel: string, listener: (event: IpcEventLike, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
  on(channel: string, listener: (event: IpcEventLike, ...args: unknown[]) => void): unknown;
  removeAllListeners(channel: string): unknown;
}

export type SenderCheck = (event: IpcEventLike) => boolean;

/** Fixed-text error for a refused IPC call. */
export class IpcRefused extends Error {
  constructor(
    readonly reason: 'sender' | 'request' | 'response' | 'not_built' | 'handler',
    channel: string,
  ) {
    super(`ipc ${reason}: ${channel}`);
    this.name = 'IpcRefused';
  }
}

/** The implementation a domain needs: one function per invoke and send channel. */
export type DomainImpl<M extends ChannelMap> = {
  [K in keyof M as M[K] extends InvokeChannel | SendChannel ? K : never]: M[K] extends InvokeChannel<
    infer Req,
    infer Res
  >
    ? (request: z.output<Req>, event: IpcEventLike) => z.input<Res> | Promise<z.input<Res>>
    : M[K] extends SendChannel<infer P>
      ? (payload: z.output<P>, event: IpcEventLike) => void
      : never;
};

export interface Registration {
  /** Channel names this registration handles. */
  readonly channels: string[];
  /** Removes every handler it added. */
  dispose(): void;
}

/**
 * Registers every invoke and send channel of a domain. Channels without an implementation answer with
 * IpcRefused('not_built') (invoke) or are dropped (send) until the owning slice provides them.
 * `onRefused` hears about every refused call (S4's logger records it as a fixed-text error).
 */
export function registerDomain<M extends ChannelMap>(
  ipc: IpcMainLike,
  isOurs: SenderCheck,
  channels: M,
  impl: Partial<DomainImpl<M>>,
  onRefused: (err: IpcRefused) => void = () => undefined,
): Registration {
  const names: string[] = [];
  const impls = impl as Record<string, ((payload: unknown, event: IpcEventLike) => unknown) | undefined>;
  for (const [key, channel] of Object.entries(channels)) {
    if (channel.kind === 'event') continue;
    const fn = impls[key];
    names.push(channel.name);
    if (channel.kind === 'invoke') {
      ipc.handle(channel.name, async (event, ...args) => {
        const refuse = (reason: IpcRefused['reason']) => {
          const e = new IpcRefused(reason, channel.name);
          onRefused(e);
          return e;
        };
        if (!isOurs(event)) throw refuse('sender');
        const request = channel.request.safeParse(args[0]);
        if (!request.success || args.length > 1) throw refuse('request');
        if (fn === undefined) throw refuse('not_built');
        let answer: unknown;
        try {
          answer = await fn(request.data, event);
        } catch {
          // The handler's own error may carry paths or text; the renderer only ever sees fixed text.
          throw refuse('handler');
        }
        const response = channel.response.safeParse(answer);
        if (!response.success) throw refuse('response');
        return response.data;
      });
    } else {
      ipc.on(channel.name, (event, ...args) => {
        const payload = channel.payload.safeParse(args[0]);
        if (!isOurs(event)) onRefused(new IpcRefused('sender', channel.name));
        else if (!payload.success || args.length > 1) onRefused(new IpcRefused('request', channel.name));
        else if (fn === undefined) onRefused(new IpcRefused('not_built', channel.name));
        else {
          try {
            fn(payload.data, event);
          } catch {
            onRefused(new IpcRefused('handler', channel.name));
          }
        }
      });
    }
  }
  return {
    channels: names,
    dispose() {
      for (const channel of Object.values(channels)) {
        if (channel.kind === 'invoke') ipc.removeHandler(channel.name);
        else if (channel.kind === 'send') ipc.removeAllListeners(channel.name);
      }
    },
  };
}

/** The part of a webContents that receives events. */
export interface EventTarget {
  send(channel: string, ...args: unknown[]): void;
}

/** Sends an event to a renderer after validating it; returns false (and sends nothing) if the payload is invalid. */
export function emit<P extends z.ZodType>(target: EventTarget, channel: EventChannel<P>, payload: z.input<P>): boolean {
  const parsed = channel.payload.safeParse(payload);
  if (!parsed.success) return false;
  target.send(channel.name, parsed.data);
  return true;
}
