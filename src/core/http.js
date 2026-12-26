import { AppError } from './errors.js';

/** A failed call of a fixed service. `sent` is false if the request certainly did not arrive. */
export class ServiceError extends AppError {
  constructor(message, { status = 0, body = null, sent = true, retryAfter = 0 } = {}) {
    super(502, 'service', message);
    this.serviceStatus = status;
    this.body = body;
    this.sent = sent;
    this.retryAfter = retryAfter;
  }
}

/** Calls a service whose address is part of the program (search, networks). */
export async function callService(name, url, { method = 'GET', headers = {}, json, form, timeoutMs = 30_000, signal } = {}) {
  let response;
  try {
    response = await fetch(url, {
      method, redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
      headers: { Accept: 'application/json', ...(json !== undefined && { 'Content-Type': 'application/json' }), ...(form && { 'Content-Type': 'application/x-www-form-urlencoded' }), ...headers },
      body: json !== undefined ? JSON.stringify(json) : form ? new URLSearchParams(form).toString() : undefined,
    });
  } catch (error) {
    const code = error.cause?.code ?? '';
    const never = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'].includes(code);
    throw new ServiceError(never ? `${name} cannot be reached. Is this PC connected to the internet?` : `${name} did not answer in time.`, { sent: !never });
  }
  const text = (await response.text().catch(() => '')).slice(0, 2_000_000);
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* explained by the status */ }
  if (!response.ok) throw new ServiceError(`${name} answered with ${response.status}.`, { status: response.status, body, retryAfter: Number(response.headers.get('retry-after')) || 0 });
  return { status: response.status, headers: response.headers, body };
}
