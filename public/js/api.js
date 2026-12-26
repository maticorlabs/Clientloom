/** Requests to the program. Every failure becomes an ApiError with a sentence for the person. */
export class ApiError extends Error {
  constructor(status, { code = 'network', message, fields = {}, details = {} }) {
    super(message);
    Object.assign(this, { status, code, fields: fields ?? {}, details: details ?? {} });
  }
}

let token = '';
let onSignedOut = () => {};
export const setToken = (value) => { token = value ?? ''; };
export const whenSignedOut = (handler) => { onSignedOut = handler; };

async function request(method, path, body, { background = false } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method, cache: 'no-store',
      headers: { ...(method !== 'GET' && { 'X-CSRF-Token': token }), ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(background && { 'X-Background': '1' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, { message: 'The program does not answer. Is it still running? Start it again with start.cmd.' });
  }
  const type = response.headers.get('content-type') ?? '';
  if (response.ok) return type.includes('json') && !response.headers.get('content-disposition') ? response.json() : response.blob();
  const data = type.includes('json') ? await response.json().catch(() => ({})) : {};
  const error = new ApiError(response.status, data.error ?? { message: 'The program gave an unexpected answer. Please load the page again.' });
  error.signedOut = response.status === 401 && !/^\/api\/(login|setup)$/.test(path);
  if (error.signedOut) onSignedOut();
  throw error;
}

export const api = {
  get: (path, options) => request('GET', path, undefined, options),
  post: (path, body = {}) => request('POST', path, body),
  put: (path, body) => request('PUT', path, body),
  patch: (path, body) => request('PATCH', path, body),
  del: (path, body = {}) => request('DELETE', path, body),
};

/** Builds a query string and leaves out empty values. */
export function query(values) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) if (value !== '' && value !== null && value !== undefined && value !== false) params.set(name, value === true ? '1' : String(value));
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** Offers data as a file. */
export function saveFile(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
