import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { checkUrl, isPublicAddress, Refused } from './address.js';

/**
 * The name is resolved and checked in the same step whose result is used for the connection.
 * A name that changes its address between check and connection therefore has no effect.
 */
export function guardedLookup(resolve = dns.lookup) {
  return (host, options, callback) => {
    resolve(host, { all: true, verbatim: true }, (error, addresses) => {
      if (error) return callback(error);
      if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) return callback(new Refused('The address belongs to an internal network and is not read.'));
      if (options.all) return callback(null, addresses);
      const first = addresses.find((a) => !options.family || a.family === options.family) ?? addresses[0];
      return callback(null, first.address, first.family);
    });
  };
}

function decode(buffer, contentType) {
  const head = buffer.subarray(0, 2048).toString('latin1');
  const name = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(name).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

/**
 * Creates the only function that opens foreign websites. It follows no redirects itself; the
 * caller decides about each step again. `testHosts` maps names to ports on 127.0.0.1 and can
 * only be passed in program code (by the tests).
 */
export function createFetcher({ testHosts = null, resolve } = {}) {
  const lookup = guardedLookup(resolve);

  return function fetchOnce(address, { userAgent, maxBytes = 2 * 1024 * 1024, timeoutMs = 20_000, signal, accept = 'text/html,application/xhtml+xml' } = {}) {
    const url = checkUrl(address);
    const testPort = testHosts?.get(url.hostname);
    const local = testPort !== undefined;
    const client = url.protocol === 'https:' && !local ? https : http;
    const limits = [AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])];
    return new Promise((resolvePromise, reject) => {
      const fail = (error) => reject(error.name === 'TimeoutError' || error.cause?.name === 'TimeoutError' || error.code === 'ABORT_ERR' ? Object.assign(new Error('The website did not answer in time.'), { code: 'TIMEOUT', aborted: signal?.aborted }) : error);
      const request = client.request({
        protocol: client === https ? 'https:' : 'http:', host: local ? '127.0.0.1' : url.hostname, port: local ? testPort : undefined, path: url.pathname + url.search, method: 'GET', agent: false,
        ...(local ? {} : { lookup, servername: url.hostname }),
        headers: { Host: url.host, 'User-Agent': userAgent, Accept: accept, 'Accept-Encoding': 'gzip, br', 'Accept-Language': 'en, de;q=0.8, *;q=0.5' },
        signal: AbortSignal.any(limits), maxHeaderSize: 32 * 1024,
      });
      request.on('socket', (socket) => socket.once('connect', () => {
        // Second barrier in case the first one is ever changed by mistake.
        if (!local && !isPublicAddress(socket.remoteAddress ?? '')) request.destroy(new Refused('The address belongs to an internal network and is not read.'));
      }));
      request.on('error', fail);
      request.on('response', (response) => {
        const headers = response.headers;
        const type = String(headers['content-type'] ?? '');
        const result = { url: url.href, status: response.statusCode, headers, type, text: '', truncated: false };
        const wanted = response.statusCode === 200 && (accept.startsWith('text/plain') || !type || /html|xml|text\/plain/i.test(type));
        if (!wanted) {
          response.destroy();
          return resolvePromise(result);
        }
        const encoding = String(headers['content-encoding'] ?? '').toLowerCase();
        const unpack = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, br: zlib.createBrotliDecompress, deflate: zlib.createInflate }[encoding];
        const stream = unpack ? response.pipe(unpack()) : response;
        const parts = [];
        let size = 0;
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          result.text = decode(Buffer.concat(parts), type);
          resolvePromise(result);
        };
        stream.on('data', (part) => {
          if (finished) return;
          const room = maxBytes - size;
          parts.push(part.length > room ? part.subarray(0, room) : part);
          size += part.length;
          if (size >= maxBytes) {
            result.truncated = true;
            finish();
            response.destroy();
          }
        });
        stream.on('end', finish);
        stream.on('error', (error) => (finished ? undefined : fail(error)));
        response.on('error', (error) => (finished ? undefined : fail(error)));
        response.on('aborted', () => (finished ? undefined : fail(new Error('The website ended the connection.'))));
      });
      request.end();
    });
  };
}
