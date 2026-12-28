import { randomBytes } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { hostname } from 'node:os';
import { ANNOTATIONS_PATH, DESIGN_REVIEW_PATH, EVENTS_PATH, MOCKS_PATH, REVIEW_HANDOFF_ID, REVIEW_MODE_META, REVIEW_TOKEN_HEADER, REVIEW_TOKEN_META } from './review-protocol.js';
import { embeddedJson } from './pack-renderer.js';
import type { LiveEvent } from './viewer/pack.js';

export const REVIEW_PORT = 19990;
const MAX_REVIEW_BYTES = 1_000_000;

export class ReviewHttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/**
 * Server-sent events for open review pages, behind the same token gate as the
 * write API. A stream is a fetch, not an EventSource, because EventSource
 * cannot send the token header.
 */
export function createEventHub() {
  const clients = new Set<ServerResponse>();
  // Reconnects need the last good rebuild even when a later edit failed.
  let design = '', error = '';
  return {
    attach(res: ServerResponse) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': connected\n\n' + design + error);
      clients.add(res);
      res.on('close', () => clients.delete(res));
    },
    send(event: LiveEvent) {
      const frame = `data: ${JSON.stringify(event)}\n\n`;
      if (event.type === 'design') { design = frame; error = ''; }
      else error = frame;
      for (const res of clients) res.write(frame);
    },
    close() { for (const res of clients) res.end(); clients.clear(); },
  };
}
export type EventHub = ReturnType<typeof createEventHub>;

export function createReviewServer(options: {
  // A function lets a live design doc serve its latest build on reload.
  html: string | (() => string);
  handoffPrompt?: string | (() => string);
  events?: EventHub;
  get?: (query: URLSearchParams) => unknown;
  post: (body: unknown) => unknown;
  designReview?: { get: () => unknown; post: (body: unknown) => unknown };
  // Mock content for the page's modal, read-only and behind the token like every API.
  mocks?: (query: URLSearchParams) => Promise<unknown>;
}): Server {
  const token = randomBytes(16).toString('hex');
  const metadata = `<meta name="${REVIEW_TOKEN_META}" content="${token}"><meta name="${REVIEW_MODE_META}" content="comments">`;
  const page = () => {
    const prompt = typeof options.handoffPrompt === 'function' ? options.handoffPrompt() : options.handoffPrompt;
    const handoff = prompt
      ? `<script id="${REVIEW_HANDOFF_ID}" type="application/json">${embeddedJson(prompt)}</script>` : '';
    return (typeof options.html === 'function' ? options.html() : options.html).replace('</head>', `${metadata}${handoff}\n</head>`);
  };
  let busy = false;
  return createServer((req, res) => {
    const reply = (status: number, body: unknown) => {
      if (res.writableEnded) return;
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    // Reject DNS rebinding before exposing the page containing the secret.
    if (!/^(localhost|127\.0\.0\.1):\d+$/.test(req.headers.host ?? '')) return reply(421, { error: 'Unknown host' });
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(page());
      return;
    }
    if (req.method === 'GET' && req.url === EVENTS_PATH && options.events) {
      if (req.headers[REVIEW_TOKEN_HEADER] !== token) return reply(403, { error: 'This page is from an older review. Reload it.' });
      options.events.attach(res);
      return;
    }
    if (options.mocks && req.method === 'GET' && req.url?.startsWith(`${MOCKS_PATH}?`)) {
      if (req.headers[REVIEW_TOKEN_HEADER] !== token) return reply(403, { error: 'This page is from an older review. Reload it.' });
      void options.mocks(new URL(req.url, 'http://localhost').searchParams).then(body => reply(200, body)).catch((error: unknown) => {
        reply(error instanceof ReviewHttpError ? error.status : 500, { error: error instanceof Error ? error.message : String(error) });
      });
      return;
    }
    const endpoint = req.url === DESIGN_REVIEW_PATH ? options.designReview : req.url?.split('?')[0] === ANNOTATIONS_PATH ? options : undefined;
    if (!endpoint || (req.method !== 'POST' && !(req.method === 'GET' && endpoint.get))) return reply(404, { error: 'Not found' });
    // Browsers omit Origin on same-origin GETs, so only writes can require it; a sandboxed frame sends "null".
    if (req.method === 'POST' && req.headers.origin !== `http://${req.headers.host}`) return reply(403, { error: 'Writes must come from this review page.' });
    if (req.headers[REVIEW_TOKEN_HEADER] !== token) return reply(403, { error: 'This page is from an older review. Reload it.' });
    if (req.method === 'GET') {
      void Promise.resolve().then(() => endpoint.get?.(new URLSearchParams(req.url?.split('?')[1]))).then(body => reply(200, body)).catch((error: unknown) => {
        reply(error instanceof ReviewHttpError ? error.status : 500, { error: error instanceof ReviewHttpError ? error.message : 'Cannot read review feedback' });
      });
      return;
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    req.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_REVIEW_BYTES) { reply(413, { error: 'Review too large' }); chunks.length = 0; }
      else if (!res.writableEnded) chunks.push(chunk);
    });
    req.on('end', () => {
      if (res.writableEnded) return;
      if (busy) return reply(409, { error: 'A review is already being recorded.' });
      busy = true;
      void (async () => {
        try {
          const result = await endpoint.post(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown);
          reply(200, result);
        } catch (error) {
          reply(error instanceof ReviewHttpError ? error.status : 400, { error: error instanceof Error ? error.message : String(error) });
        } finally { busy = false; }
      })();
    });
  });
}

export function listenForReview(server: Server, port: number, label: string, onListening?: (url: string) => void): Promise<void> {
  // A signal with no listener ends the process inside a synchronous write and leaves the design review's writer lock behind.
  // A listener runs after that write returns. `once` has removed it by then, so sending the signal again ends the process as before.
  for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.kill(process.pid, signal));
  return new Promise((resolve, reject) => {
    server.on('error', (error: NodeJS.ErrnoException) => reject(error.code === 'EADDRINUSE' ? new Error(`Port ${port} is busy. Close the other review, or choose another port.`) : error));
    server.on('close', resolve);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      const url = `http://localhost:${actualPort}/`;
      console.log(`Review ${label} at ${url}`);
      if (process.env.SSH_CONNECTION) {
        console.log('Over SSH, forward the port from your own machine first:');
        console.log(`  ssh -N -L ${actualPort}:localhost:${actualPort} ${hostname()}`);
        console.log(`Or add "LocalForward ${actualPort} localhost:${actualPort}" to that host in ~/.ssh/config to make it automatic.`);
      }
      console.log('Waiting for your review. Ctrl+C stops.');
      onListening?.(url);
    });
  });
}
