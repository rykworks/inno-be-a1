import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { seconds, ThrottlerModule } from '@nestjs/throttler';
import { validate } from '../config/env.validate.js';
import { createSchemaValidationPipe } from '../config/schema-validation.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { GlobalExceptionFilter } from './filters/global-exception.filter.js';
import { RateLimitGuard } from './guards/rate-limit.guard.js';
import { TransformInterceptor } from './interceptors/transform.interceptor.js';

@Module({
  imports: [
    ConfigModule.forRoot({ validate, isGlobal: true }),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        errorMessage: 'Too many requests, please try again later',
        throttlers: [
          {
            ttl: seconds(
              Number(config.getOrThrow<number>('RATE_LIMIT_TTL_SECONDS')),
            ),
            limit: (context) => {
              const handlerName = context.getHandler().name;
              const limitKey =
                handlerName === 'register' ||
                handlerName === 'resendConfirmationRegistration'
                  ? 'REGISTRATION_RATE_LIMIT'
                  : 'RATE_LIMIT_MAX';

              return Number(config.getOrThrow<number>(limitKey));
            },
          },
        ],
      }),
    }),
    PrismaModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useFactory: () => createSchemaValidationPipe(),
    },
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: TransformInterceptor,
    },
    RateLimitGuard,
    {
      provide: APP_GUARD,
      useExisting: RateLimitGuard,
    },
  ],
})
export class CoreModule {}
