import { APIException } from '../../common/exceptions/api.exception.js';

export enum AuthErrorCode {
  USER_ALREADY_EXISTS = 'USER_ALREADY_EXISTS',
  INVALID_USER_CREDENTIALS = 'INVALID_USER_CREDENTIALS',
  MAX_ATTEMPTS_EXCEEDED = 'MAX_ATTEMPTS_EXCEEDED',
  INVALID_OR_EXPIRED_CONFIRMATION = 'INVALID_OR_EXPIRED_CONFIRMATION',
  RESEND_COOLDOWN_ACTIVE = 'RESEND_COOLDOWN_ACTIVE',
  CONFIRMATION_DELIVERY_FAILED = 'CONFIRMATION_DELIVERY_FAILED',
}

export class UserAlreadyExistsException extends APIException {
  constructor(email: string) {
    super(409, 'User already exists', [
      {
        code: AuthErrorCode.USER_ALREADY_EXISTS,
        field: 'email',
        message: `A user with ${email} already exists`,
      },
    ]);
  }
}

export class ConfirmationDeliveryFailedException extends APIException {
  constructor() {
    super(503, 'Failed to send confirmation email', [
      {
        code: AuthErrorCode.CONFIRMATION_DELIVERY_FAILED,
        field: 'email',
        message:
          'Account is saved in pending state, but confirmation email could not be delivered. Try resending later',
      },
    ]);
  }
}

export class InvalidOrExpiredConfirmationException extends APIException {
  constructor(field: 'token' | 'code' | 'email') {
    const message =
      field === 'email'
        ? 'No pending registration confirmation found for this email'
        : `Confirmation ${field} is invalid, expired, or already used`;

    super(400, 'Invalid or expired confirmation data', [
      {
        code: AuthErrorCode.INVALID_OR_EXPIRED_CONFIRMATION,
        field,
        message,
      },
    ]);
  }
}

export class ConfirmationAttemptsExceededException extends APIException {
  constructor() {
    super(429, 'Maximum confirmation attempts exceeded', [
      {
        code: AuthErrorCode.MAX_ATTEMPTS_EXCEEDED,
        field: 'code',
        message: 'Maximum number of verification attempts has been reached',
      },
    ]);
  }
}

export class ResendCooldownException extends APIException {
  constructor(retryAfterSeconds: number) {
    super(429, 'Too many confirmation resend requests', [
      {
        code: AuthErrorCode.RESEND_COOLDOWN_ACTIVE,
        field: 'email',
        message: `Please wait ${retryAfterSeconds} seconds before requesting a new confirmation`,
      },
    ]);
  }
}
