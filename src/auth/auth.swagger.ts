import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import {
  ApiErrorResponse,
  ApiSuccessResponse,
} from '../common/decorators/api-response.decorator.js';
import { RateLimitErrorCode } from '../common/exceptions/rate-limit.exception.js';
import {
  ActiveUserResponseDto,
  PendingConfirmationResponseDto,
} from './dto/auth-responses.dto.js';
import { AuthErrorCode } from './exceptions/auth.exceptions.js';

const ApiConfirmationDeliveryFailedResponse = () =>
  ApiErrorResponse(
    HttpStatus.SERVICE_UNAVAILABLE,
    'Failed to send confirmation email',
    [
      {
        code: AuthErrorCode.CONFIRMATION_DELIVERY_FAILED,
        field: 'email',
        message:
          'Account is saved in pending state, but confirmation email could not be delivered. Try resending later',
      },
    ],
  );

export const ApiRegister = () =>
  applyDecorators(
    ApiOperation({ summary: 'Register a new user' }),
    ApiSuccessResponse(
      ActiveUserResponseDto,
      HttpStatus.CREATED,
      'User registered successfully',
    ),
    ApiSuccessResponse(
      PendingConfirmationResponseDto,
      HttpStatus.ACCEPTED,
      'Registration confirmation required',
    ),
    ApiErrorResponse(HttpStatus.CONFLICT, 'User already exists', [
      {
        code: AuthErrorCode.USER_ALREADY_EXISTS,
        field: 'email',
        message: 'A user with user@example.com already exists',
      },
    ]),
    ApiErrorResponse(HttpStatus.BAD_REQUEST, 'Validation Error', [
      {
        code: 'VALIDATION_ERROR',
        field: 'password',
        message: 'Password must contain at least 8 characters',
      },
    ]),
    ApiErrorResponse(HttpStatus.TOO_MANY_REQUESTS, 'Too many requests', [
      {
        code: RateLimitErrorCode.RATE_LIMIT_EXCEEDED,
        field: 'general',
        message: 'Too many requests, please try again in 60 seconds',
      },
    ]),
    ApiConfirmationDeliveryFailedResponse(),
  );

export const ApiConfirmRegistration = () =>
  applyDecorators(
    ApiOperation({
      summary: 'Confirm user registration via OTP or magic link',
    }),
    ApiSuccessResponse(
      ActiveUserResponseDto,
      HttpStatus.OK,
      'Registration confirmed successfully',
    ),
    ApiErrorResponse(
      HttpStatus.BAD_REQUEST,
      'Invalid or expired confirmation data',
      [
        {
          code: AuthErrorCode.INVALID_OR_EXPIRED_CONFIRMATION,
          field: 'code',
          message: 'Confirmation code is invalid, expired, or already used',
        },
      ],
    ),
    ApiErrorResponse(
      HttpStatus.TOO_MANY_REQUESTS,
      'Maximum confirmation attempts exceeded',
      [
        {
          code: AuthErrorCode.MAX_ATTEMPTS_EXCEEDED,
          field: 'code',
          message: 'Maximum number of verification attempts has been reached',
        },
      ],
    ),
  );

export const ApiResendConfirmRegistration = () =>
  applyDecorators(
    ApiOperation({
      summary: 'Resend confirmation token',
    }),
    ApiSuccessResponse(
      PendingConfirmationResponseDto,
      HttpStatus.ACCEPTED,
      'Confirmation token has been resent',
    ),
    ApiErrorResponse(
      HttpStatus.BAD_REQUEST,
      'No pending registration confirmation found for this email',
      [
        {
          code: AuthErrorCode.INVALID_OR_EXPIRED_CONFIRMATION,
          field: 'email',
          message: 'No pending registration confirmation found for this email',
        },
      ],
    ),
    ApiErrorResponse(
      HttpStatus.TOO_MANY_REQUESTS,
      'Too many confirmation resend requests',
      [
        {
          code: AuthErrorCode.RESEND_COOLDOWN_ACTIVE,
          field: 'email',
          message: `Please wait 60 seconds before requesting a new confirmation`,
        },
      ],
    ),
    ApiConfirmationDeliveryFailedResponse(),
  );
