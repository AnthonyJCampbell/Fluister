// Typed IPC channels (SPEC §3.3, §3.7). A domain file declares its channels with zod schemas; main validates every
// payload that crosses the boundary, in both directions.
//   invoke: renderer asks, main answers (ipcRenderer.invoke / ipcMain.handle)
//   send:   renderer tells main, no answer (ipcRenderer.send / ipcMain.on)
//   event:  main tells a renderer (webContents.send / ipcRenderer.on)
import { z } from 'zod';

export interface InvokeChannel<Req extends z.ZodType = z.ZodType, Res extends z.ZodType = z.ZodType> {
  readonly kind: 'invoke';
  readonly name: string;
  readonly request: Req;
  readonly response: Res;
}
export interface SendChannel<P extends z.ZodType = z.ZodType> {
  readonly kind: 'send';
  readonly name: string;
  readonly payload: P;
}
export interface EventChannel<P extends z.ZodType = z.ZodType> {
  readonly kind: 'event';
  readonly name: string;
  readonly payload: P;
}
export type Channel = InvokeChannel | SendChannel | EventChannel;
export type ChannelMap = Readonly<Record<string, Channel>>;

export const invoke = <Req extends z.ZodType, Res extends z.ZodType>(
  name: string,
  request: Req,
  response: Res,
): InvokeChannel<Req, Res> => ({ kind: 'invoke', name, request, response });

export const send = <P extends z.ZodType>(name: string, payload: P): SendChannel<P> => ({
  kind: 'send',
  name,
  payload,
});

export const event = <P extends z.ZodType>(name: string, payload: P): EventChannel<P> => ({
  kind: 'event',
  name,
  payload,
});

/** No payload. */
export const none = z.undefined();

/** A Result<T, E> as it crosses IPC. */
export const result = <T extends z.ZodType, E extends readonly [string, ...string[]]>(value: T, errors: E) =>
  z.discriminatedUnion('ok', [
    z.strictObject({ ok: z.literal(true), value }),
    z.strictObject({ ok: z.literal(false), error: z.enum(errors) }),
  ]);

/** Ids that renderers pass instead of paths (§3.7). */
export const id = z.string().min(1).max(128);
export const dictationId = z.string().min(1).max(64);

/** 16-bit PCM frame; structured clone keeps the typed array across IPC. At most 1 s per frame. */
export const pcmFrame = z.custom<Int16Array>((x) => x instanceof Int16Array && x.length <= 16_000, {
  message: 'expected an Int16Array of at most 16000 samples',
});
