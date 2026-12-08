// lint-as: packages/desktop/src/main/adapters/download.ts
// expect: fluister/no-network-imports=10
import http from 'node:http';
import https from 'https';
import net from 'net';
import tls from 'node:tls';
import { net as electronNet } from 'electron';
import * as electron from 'electron';
const http2 = require('node:http2');
const { net: requiredNet } = require('electron');
const viaMember = electron.net;

export async function get() {
  await fetch('https://example.com/');
  return new WebSocket('wss://example.com/');
}
export const used = [http, https, net, tls, electronNet, http2, requiredNet, viaMember];
