// Error rejections in the mock backend (T-141).
//
// The wire contract (§7.10): commands return `Result<T, AppError>`; the
// `Err` arm crosses `invoke` as a REJECTED promise whose rejection value is
// the serialized `AppError` — a plain object, not an `Error` instance. The
// mocks model exactly that: UI code branches on `code` and `params`, and
// the tests assert that shape — the `message_key` included, pinned to the
// backend's catalog key (the parity oracle: the mock answers exactly what
// the backend answers, D-273 reading 8; the twins migrate with the wire's
// key adoption, D-451).

import type { AppErrorWire, ErrorCode } from '../contract'

/**
 * Builds a wire-shaped `AppError`. The `message_key` mirrors the
 * backend's catalog key for the same refusal (the parity oracle,
 * D-273 reading 8; the mock twins follow the wire's key adoption,
 * D-451); tests pin `code`, `params` and the message key.
 */
export function mockAppError(
  code: ErrorCode,
  messageKey: string,
  params: Record<string, string> = {},
): AppErrorWire {
  return { code, message_key: messageKey, params, details: null }
}

/** Rejects with a wire-shaped `AppError` — the mock's `Err` arm. */
export function rejectWith(
  code: ErrorCode,
  messageKey: string,
  params: Record<string, string> = {},
): Promise<never> {
  return Promise.reject(mockAppError(code, messageKey, params))
}
