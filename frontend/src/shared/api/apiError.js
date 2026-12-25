// Normalizes the backend's error shape ({ code, message, details, requestId },
// see backend/src/middleware/error.middleware.js) into one predictable object
// regardless of where the failure happened (network, validation, server).
export class ApiError extends Error {
  constructor(/** @type {any} */ { code, message, details, requestId, status, retryAfterSeconds }) {
    super(message || 'Something went wrong');
    this.code = code || 'UNKNOWN';
    this.details = details;
    this.requestId = requestId;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds; // from the Retry-After header of a 429 or a BUSY 503
  }
}

export function toApiError(/** @type {any} */ error) {
  if (error.response) {
    const { data, status } = error.response;
    return new ApiError({
      code: data?.code,
      message: data?.message,
      details: data?.details,
      requestId: data?.requestId,
      status,
      retryAfterSeconds: Number(error.response.headers?.['retry-after']) || undefined,
    });
  }
  return new ApiError(
    /** @type {any} */ ({ code: 'NETWORK_ERROR', message: 'Could not reach the server' })
  );
}
