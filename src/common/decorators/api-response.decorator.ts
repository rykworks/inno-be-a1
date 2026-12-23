import { applyDecorators, HttpStatus, type Type } from '@nestjs/common';
import {
  ApiExtraModels,
  getSchemaPath,
  ApiResponse as SwaggerResponse,
} from '@nestjs/swagger';
import {
  ApiErrorDetail,
  ApiResponse,
  ErrorResponse,
} from '../dto/api-response.dto.js';

export const ApiSuccessResponse = (
  model: Type<unknown>,
  status: HttpStatus = HttpStatus.OK,
  description = 'Request completed successfully',
) =>
  applyDecorators(
    ApiExtraModels(ApiResponse, model),
    SwaggerResponse({
      status,
      description,
      schema: {
        allOf: [
          { $ref: getSchemaPath(ApiResponse) },
          {
            properties: {
              code: { type: 'number', example: status },
              message: { type: 'string', example: description },
              data: { $ref: getSchemaPath(model) },
            },
          },
        ],
      },
    }),
  );

export const ApiErrorResponse = (
  status: HttpStatus,
  message: string,
  errorsExample?: ApiErrorDetail[],
) =>
  applyDecorators(
    ApiExtraModels(ErrorResponse, ApiErrorDetail),
    SwaggerResponse({
      status,
      description: message,
      schema: {
        allOf: [
          { $ref: getSchemaPath(ErrorResponse) },
          {
            properties: {
              code: { type: 'number', example: status },
              message: { type: 'string', example: message },
              ...(errorsExample && {
                errors: {
                  type: 'array',
                  items: { $ref: getSchemaPath(ApiErrorDetail) },
                  example: errorsExample,
                },
              }),
            },
          },
        ],
      },
    }),
  );
