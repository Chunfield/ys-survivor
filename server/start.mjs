import http from 'node:http';
import { constants } from 'node:fs';
import { access, readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { CAPACITY, WIN_SCORE, roomCode } from '../src/match-rules.mjs';
import { Match } from './match.mjs';

const entry = new URL('../index.html', import.meta.url);
const STEP = 1 / 60;

export async function startArenaServer({ host = '127.0.0.1', port = 4173, pagePath = entry } = {}) {
  await access(pagePath, constants.R_OK);
  const rooms = new Map();
  const httpServer = http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); }
    catch { res.writeHead(400).end(); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
    if (url.pathname !== '/' && url.pathname !== '/index.html') { res.writeHead(404).end(); return; }
    try {
      const page = req.method === 'GET' ? await readFile(pagePath) : undefined;
      const size = page?.length ?? (await stat(pagePath)).size;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': size, 'Cache-Control': 'no-store' });
      res.end(page);
    } catch {
      res.writeHead(503, { 'Cache-Control': 'no-store' }).end();
    }
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: false });
  function send(ws, data) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
  }
  function broadcast(room) {
    const data = JSON.stringify(room.game.snapshot());
    for (const ws of room.peers.values()) {
      if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 64 * 1024) ws.send(data);
    }
  }
  httpServer.on('upgrade', (req, socket, head) => {
    let code, look, slots;
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname !== '/arena') { socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) {
        socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return;
      }
      code = roomCode(url.searchParams.get('room'));
      look = url.searchParams.get('look');
      slots = url.searchParams.get('slots');
    } catch { /* invalid request */ }
    if (!code) { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return; }
    sockets.handleUpgrade(req, socket, head, ws => sockets.emit('connection', ws, code, look, slots));
  });
  sockets.on('connection', (ws, code, look, slots) => {
    const room = rooms.get(code) ?? { game: new Match(), peers: new Map() };
    const slot = room.game.join(look, slots);
    if (!slot) {
      send(ws, { type: 'error', code: 'full' });
      ws.close(4004, 'Room full'); return;
    }
    rooms.set(code, room);
    room.peers.set(slot, ws);
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('message', (bytes, binary) => {
      if (binary) return;
      let message;
      try { message = JSON.parse(bytes.toString()); } catch { return; }
      room.game.receive(slot, message);
    });
    ws.once('close', () => {
      room.peers.delete(slot);
      room.game.leave(slot);
      if (room.peers.size) broadcast(room);
      else rooms.delete(code);
    });
    send(ws, { type: 'welcome', slot, room: code, capacity: CAPACITY, winScore: WIN_SCORE });
    broadcast(room);
  });
  await new Promise((done, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, () => { httpServer.removeListener('error', reject); done(); });
  });
  let last = performance.now(), carry = 0, ticks = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    carry += Math.min((now - last) / 1000, 0.2);
    last = now;
    let publish = false;
    while (carry >= STEP) {
      for (const { game } of rooms.values()) game.step(STEP);
      carry -= STEP;
      if (++ticks % 3 === 0) publish = true;
    }
    if (publish) for (const room of rooms.values()) broadcast(room);
  }, 12);
  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false; ws.ping();
    }
  }, 15000);
  return {
    port: httpServer.address().port,
    async close() {
      clearInterval(timer); clearInterval(heartbeat);
      for (const ws of sockets.clients) ws.terminate();
      await Promise.all([
        new Promise(r => sockets.close(r)),
        new Promise(r => httpServer.close(r)),
      ]);
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2), lan = args.includes('--lan');
  const at = args.indexOf('--port'), port = at >= 0 ? Number(args[at + 1]) : 4173;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('--port 需要 1–65535 之间的整数');
  try {
    const server = await startArenaServer({ host: lan ? '0.0.0.0' : '127.0.0.1', port });
    console.log('本机主菜单    http://127.0.0.1:' + server.port + '/');
    if (lan) {
      for (const rows of Object.values(networkInterfaces())) for (const nic of rows ?? []) {
        if (nic.family === 'IPv4' && !nic.internal) console.log('局域网主菜单  http://' + nic.address + ':' + server.port + '/');
      }
    }
    console.log('同一房间支持 2–6 名玩家，按 Ctrl+C 停止服务。');
    let stopping = false;
    const stop = () => { if (!stopping) { stopping = true; server.close().catch(console.error); } };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  } catch (e) {
    console.error(e.code === 'EADDRINUSE' ? '端口 ' + port + ' 已被占用，可用 --port 指定另一个端口。' : e.message);
    process.exitCode = 1;
  }
}
