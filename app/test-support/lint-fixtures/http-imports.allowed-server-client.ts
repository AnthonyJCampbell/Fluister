// lint-as: packages/engines/src/whisper/server-client.ts
// expect: none
// The one engines file allowed to use the network (loopback whisper-server, SPEC §2.4).
import http from 'node:http';

export const used = [http];
