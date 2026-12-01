import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import {
  ApiErrorResponse,
  ApiSuccessResponse,
} from '../common/decorators/api-response.decorator.js';
import {
  ActiveUserResponseDto,
  PendingConfirmationResponseDto,
} from './dto/auth-responses.dto.js';

export const ApiRegister = () =>
  applyDecorators(
    ApiOperation({ summary: 'Register a new user' }),
    ApiSuccessResponse(
      ActiveUserResponseDto,
      HttpStatus.CREATED,
      'User registered',
    ),
    ApiSuccessResponse(PendingConfirmationResponseDto, HttpStatus.ACCEPTED),
    ApiErrorResponse(
      HttpStatus.CONFLICT,
      "A user with email 'user@example.com' already exists",
    ),
  );
