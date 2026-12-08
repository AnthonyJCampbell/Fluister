// lint-as: packages/desktop/src/main/adapters/http.ts
// expect: none
// The one desktop file allowed to use the network (SPEC §2.4).
import https from 'node:https';
import { net, session } from 'electron';

export { net as electronNet } from 'electron';
export const used = [https, net, fetch, globalThis.fetch, session.defaultSession.fetch];
