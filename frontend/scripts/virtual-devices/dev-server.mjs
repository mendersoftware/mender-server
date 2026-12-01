// Copyright 2026 Northern.tech AS
//
//    Licensed under the Apache License, Version 2.0 (the "License");
//    you may not use this file except in compliance with the License.
//    You may obtain a copy of the License at
//
//        http://www.apache.org/licenses/LICENSE-2.0
//
//    Unless required by applicable law or agreed to in writing, software
//    distributed under the License is distributed on an "AS IS" BASIS,
//    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//    See the License for the specific language governing permissions and
//    limitations under the License.
// Development server for the UI's virtual devices. It provides what a deployment provides through
// VIRTUAL_DEVICE_ASSETS_URL and VIRTUAL_DEVICE_RELAY_URL:
//  - assets, with Range and CORS support (the disks are read lazily by range from the UI's origin):
//      /unkernel.wasm          the kernel matching the disks (from this package's unkernel)
//      /distros/debian.erofs   the base distro (downloaded once by unkernel's fetchDistro)
//      /disks/*.img            golden disks built with `npm run build-images`
//      /demo/*                 demo artifacts
//      /server.crt             optional: a server certificate the guests should trust
//  - /wisp/ : a minimal Wisp v1 relay for the guests' TCP connections that only connects to
//    allowlisted host:port pairs, so it can't be abused as an open TCP proxy.
//
// Usage: ASSETS_DIR=./assets WISP_ALLOW=hosted.mender.io:443,<storage-host>:443 npm run serve
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fetchDistro } from 'unkernel/node';
import { WebSocketServer } from 'ws';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const PORT = Number(process.env.PORT ?? 8081);
const ASSETS_DIR = path.resolve(process.env.ASSETS_DIR ?? path.join(HERE, 'assets'));
const ALLOW = (process.env.WISP_ALLOW ?? '')
  .split(',')
  .map(entry => entry.trim().toLowerCase())
  .filter(Boolean);
if (!ALLOW.length) {
  console.error('WISP_ALLOW is empty: set it to the server and artifact storage host:port pairs, e.g. hosted.mender.io:443,<bucket host>:443');
  process.exit(1);
}

const distro = await fetchDistro('debian');
const FILES = {
  '/unkernel.wasm': path.join(HERE, 'node_modules/unkernel/dist/unkernel.wasm'),
  '/distros/debian.erofs': distro,
  // optional: the server's certificate, for servers the guest doesn't trust by default
  '/server.crt': path.join(ASSETS_DIR, 'server.crt')
};
const DIRECTORIES = { '/disks/': path.join(ASSETS_DIR, 'disks'), '/demo/': path.join(ASSETS_DIR, 'demo') };
const TYPES = { '.wasm': 'application/wasm' };

const resolveFile = urlPath => {
  if (FILES[urlPath]) {
    return FILES[urlPath];
  }
  for (const [prefix, directory] of Object.entries(DIRECTORIES)) {
    if (urlPath.startsWith(prefix)) {
      const file = path.normalize(path.join(directory, urlPath.slice(prefix.length)));
      return file.startsWith(directory + path.sep) ? file : null; // no ../ escapes
    }
  }
  return null;
};

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Range, If-Range, If-None-Match');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges, ETag');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }
  const file = resolveFile(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  let stat;
  try {
    stat = file && fs.statSync(file);
  } catch {
    stat = null;
  }
  if (!stat?.isFile()) {
    res.writeHead(404).end('not found\n');
    return;
  }
  // a stable ETag: unkernel drops a persisted disk overlay when the image behind it changes
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Content-Type', TYPES[path.extname(file)] ?? 'application/octet-stream');
  res.setHeader('Accept-Ranges', 'bytes');
  // cacheable (also the ranges): a reload or a second device in the same browser reuses what was read
  res.setHeader('Cache-Control', 'public, max-age=3600');
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304).end();
    return;
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (!range) {
    res.writeHead(200, { 'Content-Length': stat.size });
    return req.method === 'HEAD' ? res.end() : fs.createReadStream(file).pipe(res);
  }
  const start = range[1] === '' ? Math.max(0, stat.size - Number(range[2])) : Number(range[1]);
  const end = range[1] !== '' && range[2] !== '' ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
  if (start > end || start >= stat.size) {
    res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end();
    return;
  }
  res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
  return req.method === 'HEAD' ? res.end() : fs.createReadStream(file, { start, end }).pipe(res);
});

// ---- Wisp v1 relay ---------------------------------------------------------------------------
// packet: type u8 | stream id u32le | payload
// 1 CONNECT (stream type u8 = 1 TCP, port u16le, hostname), 2 DATA, 3 CONTINUE (credit u32le), 4 CLOSE (reason u8)
const BUFFER = 128; // packets a client may send per stream before it needs more credit
const packet = (type, id, payload = Buffer.alloc(0)) => {
  const buffer = Buffer.alloc(5 + payload.length);
  buffer[0] = type;
  buffer.writeUInt32LE(id, 1);
  payload.copy(buffer, 5);
  return buffer;
};
const credit = (id, count) => {
  const payload = Buffer.alloc(4);
  payload.writeUInt32LE(count);
  return packet(3, id, payload);
};
const close = (id, reason) => packet(4, id, Buffer.of(reason));

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (!req.url.startsWith('/wisp/')) {
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
wss.on('connection', (ws, req) => {
  const peer = req.socket.remoteAddress;
  const streams = new Map();
  ws.send(credit(0, BUFFER));
  ws.on('message', raw => {
    const data = Buffer.from(raw);
    if (data.length < 5) {
      return;
    }
    const type = data[0];
    const id = data.readUInt32LE(1);
    const body = data.subarray(5);
    if (type === 1) {
      const port = body.readUInt16LE(1);
      const host = body.subarray(3).toString().toLowerCase();
      const target = `${host}:${port}`;
      if (body[0] !== 1 || !ALLOW.includes(target)) {
        console.log(`[wisp] ${peer} BLOCKED ${target}`);
        return ws.send(close(id, 0x48));
      }
      console.log(`[wisp] ${peer} stream ${id} -> ${target}`);
      const stream = { socket: net.connect({ host, port }), received: 0 };
      streams.set(id, stream);
      stream.socket.on('data', chunk => {
        if (ws.readyState === ws.OPEN) {
          for (let offset = 0; offset < chunk.length; offset += 65536) {
            ws.send(packet(2, id, chunk.subarray(offset, offset + 65536)));
          }
        }
      });
      stream.socket.on('drain', () => ws.send(credit(id, BUFFER)));
      stream.socket.on('error', error => console.log(`[wisp] stream ${id} ${target}: ${error.code ?? error.message}`));
      stream.socket.on('close', hadError => {
        if (streams.delete(id) && ws.readyState === ws.OPEN) {
          ws.send(close(id, hadError ? 0x03 : 0x02));
        }
      });
    } else if (type === 2) {
      const stream = streams.get(id);
      if (!stream) {
        return;
      }
      const flushed = stream.socket.write(body);
      // hand out new credit every half buffer, unless the TCP side is backed up (then on 'drain')
      if (!flushed) {
        stream.received = 0;
      } else if (++stream.received >= BUFFER / 2) {
        stream.received = 0;
        ws.send(credit(id, BUFFER));
      }
    } else if (type === 4) {
      const stream = streams.get(id);
      streams.delete(id);
      stream?.socket.end();
    }
  });
  ws.on('close', () => {
    streams.forEach(({ socket }) => socket.destroy());
    streams.clear();
  });
});

server.listen(PORT, '127.0.0.1', () =>
  console.log(`assets: http://localhost:${PORT}/ (${ASSETS_DIR})\nrelay:  ws://localhost:${PORT}/wisp/ allowing ${ALLOW.join(', ')}`)
);
