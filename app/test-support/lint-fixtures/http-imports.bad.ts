// lint-as: packages/desktop/src/main/adapters/download.ts
// expect: fluister/no-network-imports=20
import http from 'node:http';
import https from 'https';
import net from 'net';
import tls from 'node:tls';
import { net as electronNet } from 'electron';
import * as electron from 'electron';
const http2 = require('node:http2');
const { net: requiredNet } = require('electron');
const viaMember = electron.net;

// Re-export, destructuring and a lazily imported module.
export { net } from 'electron';
const { net: awaitedNet } = await import('electron');
import electronDefault, { session } from 'electron';
const { net: defaultNet } = electronDefault;
const lazy = await import('electron');
const lazyNet = lazy.net;

// The globals reached through a global object, and Electron's session.
export const members = [
  globalThis.fetch,
  window.WebSocket,
  self.EventSource,
  window.XMLHttpRequest,
  navigator.sendBeacon,
  session.defaultSession.fetch,
];
export const bound = [awaitedNet, defaultNet, lazyNet];

export async function get() {
  await fetch('https://example.com/');
  return new WebSocket('wss://example.com/');
}
export const used = [http, https, net, tls, electronNet, http2, requiredNet, viaMember];
