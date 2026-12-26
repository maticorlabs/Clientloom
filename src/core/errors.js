/** An expected error with a sentence that tells the user what to do. */
export class AppError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    if (extra.fields) this.fields = extra.fields;
    if (extra.details) this.details = extra.details;
    if (extra.cause) this.cause = extra.cause;
  }
}

export const invalid = (message, fields) => new AppError(400, 'invalid', message, { fields });
export const unauthenticated = (message = 'Please sign in.') => new AppError(401, 'unauthenticated', message);
export const forbidden = (message = 'Your role does not allow this.') => new AppError(403, 'forbidden', message);
export const notFound = (what = 'This entry') => new AppError(404, 'not_found', `${what} does not exist or was deleted.`);
export const conflict = (message, details) => new AppError(409, 'conflict', message, { details });
export const notReady = (message, details) => new AppError(422, 'not_ready', message, { details });
export const tooMany = (message) => new AppError(429, 'too_many', message);
