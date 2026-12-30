import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CapturingLogger, Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import request from 'supertest';
import { AuthModule } from '../src/auth/auth.module.js';
import {
  ActiveUserResponseDto,
  PendingConfirmationResponseDto,
  RegistrationConfirmationMethod,
} from '../src/auth/dto/auth-responses.dto.js';
import { AuthErrorCode } from '../src/auth/exceptions/auth.exceptions.js';
import { CoreModule } from '../src/common/core.module.js';
import { ApiResponse } from '../src/common/dto/api-response.dto.js';
import { RateLimitErrorCode } from '../src/common/exceptions/rate-limit.exception.js';
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter.js';
import {
  MailService,
  SendRegistrationConfirmationPayload,
} from '../src/mail/mail.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const USER_EMAIL = 'test@example.com';
const USER_PASSWORD = 'SecretPassword123';

type OtpMailPayload = Extract<
  SendRegistrationConfirmationPayload,
  { method: 'otp' }
>;

type MagicLinkPayload = Extract<
  SendRegistrationConfirmationPayload,
  { method: 'magic_link' }
>;

class FakeMailService {
  public sent: SendRegistrationConfirmationPayload[] = [];
  public nextError: Error | null = null;

  failNext(error = new Error('SMTP unavailable')) {
    this.nextError = error;
  }

  clear() {
    this.sent = [];
    this.nextError = null;
  }

  sendRegistrationConfirmation = vi.fn(
    (payload: SendRegistrationConfirmationPayload) => {
      if (this.nextError) {
        const error = this.nextError;
        this.nextError = null;

        return Promise.reject(error);
      }
      this.sent.push(payload);
      return Promise.resolve();
    },
  );

  lastOtpMail(to: string) {
    const lastOtpMail = this.sent.findLast(
      (item): item is OtpMailPayload =>
        item.to === to && item.method === RegistrationConfirmationMethod.Otp,
    );

    if (!lastOtpMail) {
      throw new Error(`Expected OTP mail to ${to}, but none was sent`);
    }

    return lastOtpMail;
  }

  lastMagicLinkMail(to: string) {
    const lastMagicLinkMail = this.sent.findLast(
      (item): item is MagicLinkPayload =>
        item.to === to &&
        item.method === RegistrationConfirmationMethod.MagicLink,
    );

    if (!lastMagicLinkMail) {
      throw new Error(`Expected magic link mail to ${to}, but none was sent`);
    }

    return lastMagicLinkMail;
  }

  lastMagicLinkToken(to: string): string {
    const { link } = this.lastMagicLinkMail(to);
    const { pathname, hash } = new URL(link);

    if (pathname !== '/auth/register/confirm' || !hash.startsWith('#token=')) {
      throw new Error(`Unexpected magic link format: ${link}`);
    }

    return hash.slice('#token='.length);
  }
}

function getBody<T>(res: { body: unknown }): ApiResponse<T> {
  return res.body as ApiResponse<T>;
}

describe('AuthController (e2e)', () => {
  let app: INestApplication<Server>;
  let prisma: PrismaService;
  let configService: ConfigService;
  let throttlerStorage: ThrottlerStorageService;
  const mailbox = new FakeMailService();
  const logger = new CapturingLogger();

  async function cleanDb() {
    await prisma.db.transaction(async (tx) => {
      await tx.orm.public.RegistrationChallenge.where({}).deleteAll();
      await tx.orm.public.User.where({}).deleteAll();
    });
  }

  async function registerPendingUserWithOtp(email = USER_EMAIL) {
    const result = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email,
        password: USER_PASSWORD,
      })
      .expect(202);

    const body = getBody<PendingConfirmationResponseDto>(result);
    const attemptId = body.data.attemptId;

    const { code } = mailbox.lastOtpMail(email);

    return { attemptId, code };
  }

  async function registerPendingUserWithMagicLink(email = USER_EMAIL) {
    configService.set(
      'REGISTRATION_CONFIRMATION_METHOD',
      RegistrationConfirmationMethod.MagicLink,
    );

    const result = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email,
        password: USER_PASSWORD,
      })
      .expect(202);

    const body = getBody<PendingConfirmationResponseDto>(result);
    const attemptId = body.data.attemptId;
    const token = mailbox.lastMagicLinkToken(email);

    return { result, body, attemptId, token };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [CoreModule, AuthModule],
    })
      .overrideProvider(MailService)
      .useValue(mailbox)
      .setLogger(logger)
      .compile();

    configService = moduleRef.get(ConfigService);

    const dbUrl = configService.getOrThrow<string>('DATABASE_URL');
    if (!dbUrl.includes('_test')) {
      throw new Error(
        `Unsafe DATABASE_URL for E2E tests (expected "_test"): ${dbUrl}`,
      );
    }

    app = moduleRef.createNestApplication<INestApplication<Server>>();
    await app.init();

    prisma = app.get(PrismaService);
    throttlerStorage = app.get<ThrottlerStorageService>(ThrottlerStorage);
  });

  beforeEach(async () => {
    vi.resetAllMocks();

    mailbox.clear();
    logger.clear();

    configService.set('REGISTRATION_CONFIRMATION_REQUIRED', true);
    configService.set(
      'REGISTRATION_CONFIRMATION_METHOD',
      RegistrationConfirmationMethod.Otp,
    );
    configService.set('REGISTRATION_RATE_LIMIT', 1000);
    configService.set('RATE_LIMIT_MAX', 1000);
    // reset in-memory rate-limit counters between tests
    throttlerStorage.onApplicationShutdown();

    await cleanDb();
  });

  afterAll(async () => {
    await cleanDb();
    await app.close();
  });

  describe('POST /auth/register', () => {
    const payload = {
      email: USER_EMAIL,
      password: USER_PASSWORD,
    };

    it('returns 201 with active user and sends no email when confirmation is disabled', async () => {
      configService.set('REGISTRATION_CONFIRMATION_REQUIRED', false);

      const result = await request(app.getHttpServer())
        .post('/auth/register')
        .send(payload)
        .expect(201);

      const body = getBody<ActiveUserResponseDto>(result);

      expect(body).toMatchObject({
        status: 'success',
        code: 201,
        errors: null,
        data: {
          id: expect.any(String) as string,
          email: USER_EMAIL,
          status: 'active',
        },
      });
      expect(mailbox.sendRegistrationConfirmation).not.toHaveBeenCalled();
      expect(result.text).not.toContain(USER_PASSWORD);

      await request(app.getHttpServer())
        .post('/auth/register')
        .send(payload)
        .expect(409);
    });

    it('returns 202, creates pending user with challenge, sends OTP and stores secret hashes without leaking them', async () => {
      const result = await request(app.getHttpServer())
        .post('/auth/register')
        .send(payload)
        .expect(202);

      const body = getBody<PendingConfirmationResponseDto>(result);

      expect(body).toMatchObject({
        status: 'success',
        code: 202,
        data: {
          confirmationRequired: true,
          attemptId: expect.any(String) as string,
          method: RegistrationConfirmationMethod.Otp,
          expiresInSeconds: 600,
          resendAfterSeconds: 60,
        },
        errors: null,
      });
      expect(mailbox.sendRegistrationConfirmation).toHaveBeenCalledTimes(1);
      expect(mailbox.sent).toHaveLength(1);

      const otpMail = mailbox.lastOtpMail(USER_EMAIL);
      expect(otpMail).toMatchObject({
        to: USER_EMAIL,
        method: RegistrationConfirmationMethod.Otp,
        code: otpMail.code,
        expiresInSeconds: 600,
      });

      const storedUserSecrets = await prisma.db.orm.public.User.select(
        'password_hash',
      )
        .whereUnique({ email: USER_EMAIL })
        .include('registrationChallenge', (challenge) =>
          challenge.select('secret_hash'),
        )
        .first();

      if (!storedUserSecrets?.registrationChallenge) {
        throw new Error('Expected user and registration challenge in DB');
      }

      expect(storedUserSecrets.password_hash).not.toBe(USER_PASSWORD);
      expect(storedUserSecrets.registrationChallenge.secret_hash).not.toBe(
        otpMail.code,
      );
      expect(result.text).not.toContain(USER_PASSWORD);
      expect(result.text).not.toContain(storedUserSecrets.password_hash);
      expect(result.text).not.toContain(otpMail.code);
      expect(result.text).not.toContain(
        storedUserSecrets.registrationChallenge.secret_hash,
      );
    });

    it('returns 400 on invalid payload', async () => {
      const result = await request(app.getHttpServer())
        .post('/auth/register')
        .send({
          email: 'invalid-email',
          password: '123',
        })
        .expect(400);

      const body = getBody<null>(result);

      expect(body).toMatchObject({
        status: 'error',
        code: 400,
        data: null,
      });

      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: 'VALIDATION_ERROR',
        }),
      );
      expect(mailbox.sendRegistrationConfirmation).not.toHaveBeenCalled();
      logger.assertLogged({
        level: 'warn',
        context: GlobalExceptionFilter.name,
        message: 'Request rejected',
        params: {
          method: 'POST',
          path: '/auth/register',
          statusCode: 400,
          errorCodes: ['VALIDATION_ERROR'],
        },
      });
    });

    it('returns 429 with RATE_LIMIT_EXCEEDED after the configured registration limit', async () => {
      configService.set('REGISTRATION_RATE_LIMIT', 2);

      for (const email of ['first@example.com', 'second@example.com']) {
        await request(app.getHttpServer())
          .post('/auth/register')
          .send({ email, password: USER_PASSWORD })
          .expect(202);
      }

      const result = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: 'third@example.com', password: USER_PASSWORD })
        .expect(429);

      const body = getBody<null>(result);

      expect(body).toMatchObject({
        status: 'error',
        code: 429,
        message: 'Too many requests',
        data: null,
      });
      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: RateLimitErrorCode.RATE_LIMIT_EXCEEDED,
        }),
      );
      expect(mailbox.sendRegistrationConfirmation).toHaveBeenCalledTimes(2);
      logger.assertLogged({
        level: 'warn',
        context: GlobalExceptionFilter.name,
        message: 'Request rejected',
        params: {
          method: 'POST',
          path: '/auth/register',
          statusCode: 429,
          errorCodes: [RateLimitErrorCode.RATE_LIMIT_EXCEEDED],
        },
      });
    });

    it('returns 409 if email is already taken', async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send(payload)
        .expect(202);

      const duplicateRequest = await request(app.getHttpServer())
        .post('/auth/register')
        .send(payload)
        .expect(409);

      const duplicateRequestBody = getBody<null>(duplicateRequest);

      expect(duplicateRequestBody.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.USER_ALREADY_EXISTS,
        }),
      );

      expect(mailbox.sendRegistrationConfirmation).toHaveBeenCalledTimes(1);
      expect(mailbox.sent).toHaveLength(1);
    });

    it('returns one 202 and one 409 on concurrent registration with the same email', async () => {
      const [first, second] = await Promise.all([
        request(app.getHttpServer()).post('/auth/register').send(payload),
        request(app.getHttpServer()).post('/auth/register').send(payload),
      ]);

      const statuses = [first.status, second.status].sort((a, b) => a - b);
      expect(statuses).toEqual([202, 409]);

      const conflictResponse = first.status === 409 ? first : second;
      const conflictBody = getBody<null>(conflictResponse);

      expect(conflictBody).toMatchObject({
        status: 'error',
        code: 409,
        data: null,
      });
      expect(conflictBody.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.USER_ALREADY_EXISTS,
        }),
      );
      expect(mailbox.sendRegistrationConfirmation).toHaveBeenCalledTimes(1);
      expect(mailbox.sent).toHaveLength(1);
    });

    it('returns 503 and keeps user pending if email delivery fails', async () => {
      mailbox.failNext();

      const result = await request(app.getHttpServer())
        .post('/auth/register')
        .send(payload)
        .expect(503);

      const body = getBody<null>(result);

      expect(body).toMatchObject({
        status: 'error',
        code: 503,
        data: null,
      });
      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.CONFIRMATION_DELIVERY_FAILED,
        }),
      );
      logger.assertLogged({
        level: 'error',
        context: GlobalExceptionFilter.name,
        message: 'Request failed',
        params: {
          method: 'POST',
          path: '/auth/register',
          statusCode: 503,
          errorCodes: [AuthErrorCode.CONFIRMATION_DELIVERY_FAILED],
        },
      });

      await request(app.getHttpServer())
        .post('/auth/register')
        .send(payload)
        .expect(409);
    });
  });

  describe('POST /auth/register/confirm', () => {
    function getWrongOtp(validCode: string) {
      return validCode === '000000' ? '111111' : '000000';
    }

    it('returns 400 on invalid payload', async () => {
      const result = await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({})
        .expect(400);

      const body = getBody<null>(result);

      expect(body).toMatchObject({
        status: 'error',
        code: 400,
        data: null,
      });

      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: 'VALIDATION_ERROR',
        }),
      );
    });

    it('returns 200 and activates pending user with OTP', async () => {
      const { attemptId, code } = await registerPendingUserWithOtp();

      const result = await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ attemptId, code })
        .expect(200);

      const body = getBody<ActiveUserResponseDto>(result);

      expect(body).toMatchObject({
        status: 'success',
        code: 200,
        errors: null,
        data: {
          id: expect.any(String) as string,
          email: USER_EMAIL,
          status: 'active',
        },
      });
    });

    it('returns one 200 and one 400 on concurrent confirmation with OTP', async () => {
      const { attemptId, code } = await registerPendingUserWithOtp();

      const [first, second] = await Promise.all([
        request(app.getHttpServer())
          .post('/auth/register/confirm')
          .send({ attemptId, code }),
        request(app.getHttpServer())
          .post('/auth/register/confirm')
          .send({ attemptId, code }),
      ]);

      const statuses = [first.status, second.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 400]);
    });

    it('returns 400 when already consumed OTP was sent again', async () => {
      const { attemptId, code } = await registerPendingUserWithOtp();

      await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ attemptId, code })
        .expect(200);

      const secondRequest = await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ attemptId, code })
        .expect(400);

      const body = getBody<null>(secondRequest);

      expect(body).toMatchObject({
        status: 'error',
        code: 400,
        data: null,
      });
      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.INVALID_OR_EXPIRED_CONFIRMATION,
        }),
      );
    });

    it('returns 400 on wrong OTP and keeps challenge confirmable', async () => {
      const { attemptId, code } = await registerPendingUserWithOtp();
      const wrongOtpCode = getWrongOtp(code);

      const failedAttempt = await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ attemptId, code: wrongOtpCode })
        .expect(400);

      const failedAttemptBody = getBody<null>(failedAttempt);

      expect(failedAttemptBody).toMatchObject({
        status: 'error',
        code: 400,
        data: null,
      });
      expect(failedAttemptBody.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.INVALID_OR_EXPIRED_CONFIRMATION,
        }),
      );

      await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ attemptId, code })
        .expect(200);
    });

    it('returns 429 even with valid OTP after failed max attempts allowed ', async () => {
      const { attemptId, code } = await registerPendingUserWithOtp();

      const wrongOtpCode = getWrongOtp(code);

      for (let i = 0; i < 5; i++) {
        await request(app.getHttpServer())
          .post('/auth/register/confirm')
          .send({ attemptId, code: wrongOtpCode })
          .expect(400);
      }

      const blockedAttempt = await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ attemptId, code })
        .expect(429);

      const blockedAttemptBody = getBody<null>(blockedAttempt);

      expect(blockedAttemptBody).toMatchObject({
        status: 'error',
        code: 429,
        data: null,
      });
      expect(blockedAttemptBody.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.MAX_ATTEMPTS_EXCEEDED,
        }),
      );
    });

    it('counts concurrent wrong OTP attempts and blocks the challenge at the limit', async () => {
      const { attemptId, code } = await registerPendingUserWithOtp();
      const wrongOtpCode = getWrongOtp(code);

      const responses = await Promise.all(
        Array.from({ length: 10 }, () =>
          request(app.getHttpServer())
            .post('/auth/register/confirm')
            .send({ attemptId, code: wrongOtpCode }),
        ),
      );

      const badRequests = responses.filter((res) => res.status === 400);
      const rateLimited = responses.filter((res) => res.status === 429);

      expect(badRequests).toHaveLength(5);
      expect(rateLimited).toHaveLength(5);

      const challenge = await prisma.db.orm.public.RegistrationChallenge.select(
        'attempts',
        'consumed_at',
      )
        .whereUnique({ id: attemptId })
        .first();

      expect(challenge?.attempts).toBe(5);
      expect(challenge?.consumed_at).toEqual(expect.any(Date));

      await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ attemptId, code })
        .expect(429);
    });

    it('returns 400 for non-existing attemptId', async () => {
      const { code } = await registerPendingUserWithOtp();

      const result = await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ attemptId: randomUUID(), code })
        .expect(400);

      const body = getBody<null>(result);

      expect(body).toMatchObject({
        status: 'error',
        code: 400,
        data: null,
      });

      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.INVALID_OR_EXPIRED_CONFIRMATION,
        }),
      );
    });

    it('returns 400 when OTP challenge is expired', async () => {
      const { attemptId, code } = await registerPendingUserWithOtp();

      await prisma.db.orm.public.RegistrationChallenge.select('id')
        .whereUnique({ id: attemptId })
        .update({ expires_at: new Date(Date.now() - 1000) });

      const result = await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ attemptId, code })
        .expect(400);

      const body = getBody<null>(result);

      expect(body).toMatchObject({
        status: 'error',
        code: 400,
        data: null,
      });

      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.INVALID_OR_EXPIRED_CONFIRMATION,
        }),
      );
    });
  });

  describe('POST /auth/register/resend', () => {
    it('returns 400 on invalid payload', async () => {
      await registerPendingUserWithOtp();

      const result = await request(app.getHttpServer())
        .post('/auth/register/resend')
        .send({
          email: 'invalid-email',
        })
        .expect(400);

      const body = getBody<null>(result);

      expect(body).toMatchObject({
        status: 'error',
        code: 400,
        data: null,
      });
      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: 'VALIDATION_ERROR',
        }),
      );
      expect(mailbox.sent).toHaveLength(1);
    });

    it('returns 400 for non-existing email', async () => {
      const result = await request(app.getHttpServer())
        .post('/auth/register/resend')
        .send({
          email: 'nouser@example.com',
        })
        .expect(400);

      const body = getBody<null>(result);

      expect(body).toMatchObject({
        status: 'error',
        code: 400,
        data: null,
      });
      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.INVALID_OR_EXPIRED_CONFIRMATION,
          message: 'No pending registration confirmation found for this email',
        }),
      );
      expect(mailbox.sent).toHaveLength(0);
    });

    it('returns 400, if user is already activated', async () => {
      const { attemptId, code } = await registerPendingUserWithOtp();

      await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({
          attemptId,
          code,
        })
        .expect(200);

      const result = await request(app.getHttpServer())
        .post('/auth/register/resend')
        .send({
          email: USER_EMAIL,
        })
        .expect(400);

      const body = getBody<null>(result);

      expect(body).toMatchObject({
        status: 'error',
        code: 400,
        data: null,
      });
      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.INVALID_OR_EXPIRED_CONFIRMATION,
          message: 'No pending registration confirmation found for this email',
        }),
      );
      expect(mailbox.sent).toHaveLength(1);
    });

    it('returns 429 and sends no second email during cooldown', async () => {
      await registerPendingUserWithOtp();

      const result = await request(app.getHttpServer())
        .post('/auth/register/resend')
        .send({ email: USER_EMAIL })
        .expect(429);

      const body = getBody<null>(result);

      expect(body).toMatchObject({
        status: 'error',
        code: 429,
        data: null,
      });
      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.RESEND_COOLDOWN_ACTIVE,
        }),
      );

      expect(mailbox.sent).toHaveLength(1);
    });

    it('allows only one resend on concurrent requests after cooldown', async () => {
      const { attemptId } = await registerPendingUserWithOtp();

      await prisma.db.orm.public.RegistrationChallenge.select('id')
        .whereUnique({ id: attemptId })
        .update({ last_sent_at: new Date(Date.now() - 61_000) });

      const [first, second] = await Promise.all([
        request(app.getHttpServer())
          .post('/auth/register/resend')
          .send({ email: USER_EMAIL }),
        request(app.getHttpServer())
          .post('/auth/register/resend')
          .send({ email: USER_EMAIL }),
      ]);

      const statuses = [first.status, second.status].sort((a, b) => a - b);
      expect(statuses).toEqual([202, 429]);

      const rejected = first.status === 429 ? first : second;
      const body = getBody<null>(rejected);

      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.RESEND_COOLDOWN_ACTIVE,
        }),
      );
      expect(mailbox.sendRegistrationConfirmation).toHaveBeenCalledTimes(2);
      expect(mailbox.sent).toHaveLength(2);
    });

    it('returns 429 with RATE_LIMIT_EXCEEDED after the resend limit', async () => {
      const { attemptId } = await registerPendingUserWithOtp();
      configService.set('REGISTRATION_RATE_LIMIT', 1);

      await prisma.db.orm.public.RegistrationChallenge.select('id')
        .whereUnique({ id: attemptId })
        .update({ last_sent_at: new Date(Date.now() - 61000) });

      await request(app.getHttpServer())
        .post('/auth/register/resend')
        .send({ email: USER_EMAIL })
        .expect(202);

      const result = await request(app.getHttpServer())
        .post('/auth/register/resend')
        .send({ email: USER_EMAIL })
        .expect(429);

      const body = getBody<null>(result);

      expect(body).toMatchObject({
        status: 'error',
        code: 429,
        message: 'Too many requests',
        data: null,
      });
      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: RateLimitErrorCode.RATE_LIMIT_EXCEEDED,
        }),
      );
      expect(mailbox.sendRegistrationConfirmation).toHaveBeenCalledTimes(2);
    });

    it('returns 202 after cooldown, resets challenge state, invalidates OTP and confirms with new OTP', async () => {
      const { attemptId, code: oldCode } = await registerPendingUserWithOtp();

      await prisma.db.orm.public.RegistrationChallenge.select('id')
        .whereUnique({ id: attemptId })
        .update({
          last_sent_at: new Date(Date.now() - 61000),
          attempts: 5,
          consumed_at: new Date(),
        });

      const resendResult = await request(app.getHttpServer())
        .post('/auth/register/resend')
        .send({
          email: USER_EMAIL,
        })
        .expect(202);

      const resendResultBody =
        getBody<PendingConfirmationResponseDto>(resendResult);

      expect(resendResultBody).toMatchObject({
        status: 'success',
        code: 202,
        errors: null,
        data: {
          confirmationRequired: true,
          method: RegistrationConfirmationMethod.Otp,
          attemptId,
          expiresInSeconds: 600,
          resendAfterSeconds: 60,
        },
      });

      expect(mailbox.sent).toHaveLength(2);

      const { code: newCode } = mailbox.lastOtpMail(USER_EMAIL);

      await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ attemptId, code: oldCode })
        .expect(400);

      const confirmResult = await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ attemptId, code: newCode })
        .expect(200);

      const confirmedResultBody = getBody<ActiveUserResponseDto>(confirmResult);

      expect(confirmedResultBody).toMatchObject({
        status: 'success',
        code: 200,
        data: {
          email: USER_EMAIL,
          status: 'active',
        },
      });
    });
  });

  describe('POST /auth/register -- magic link registration flow', () => {
    it('registers, confirms via magic link token', async () => {
      const {
        result: registerResult,
        body: registerBody,
        token,
      } = await registerPendingUserWithMagicLink();

      expect(registerBody).toMatchObject({
        status: 'success',
        code: 202,
        errors: null,
        data: {
          confirmationRequired: true,
          method: RegistrationConfirmationMethod.MagicLink,
          attemptId: expect.any(String) as string,
          expiresInSeconds: 600,
          resendAfterSeconds: 60,
        },
      });

      expect(mailbox.sent).toHaveLength(1);
      expect(token.length).toBeGreaterThan(0);
      expect(registerResult.text).not.toContain(token);

      const confirmResult = await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ token })
        .expect(200);

      const confirmResultBody = getBody<ActiveUserResponseDto>(confirmResult);

      expect(confirmResultBody).toMatchObject({
        status: 'success',
        code: 200,
        errors: null,
        data: {
          id: expect.any(String) as string,
          email: USER_EMAIL,
          status: 'active',
        },
      });

      const reuseResult = await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ token })
        .expect(400);

      const reuseResultBody = getBody<null>(reuseResult);

      expect(reuseResultBody.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.INVALID_OR_EXPIRED_CONFIRMATION,
        }),
      );
    });

    it('returns 400 when magic link is expired', async () => {
      const { attemptId, token } = await registerPendingUserWithMagicLink();

      await prisma.db.orm.public.RegistrationChallenge.select('id')
        .whereUnique({ id: attemptId })
        .update({ expires_at: new Date(Date.now() - 1000) });

      const result = await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ token })
        .expect(400);

      const body = getBody<null>(result);

      expect(body).toMatchObject({
        status: 'error',
        code: 400,
        data: null,
      });
      expect(body.errors).toContainEqual(
        expect.objectContaining({
          code: AuthErrorCode.INVALID_OR_EXPIRED_CONFIRMATION,
        }),
      );
    });

    it('resends magic link after cooldown, invalidates old token and confirms with new token', async () => {
      const { attemptId, token: oldToken } =
        await registerPendingUserWithMagicLink();

      await prisma.db.orm.public.RegistrationChallenge.select('id')
        .whereUnique({ id: attemptId })
        .update({ last_sent_at: new Date(Date.now() - 61000) });

      const resendResult = await request(app.getHttpServer())
        .post('/auth/register/resend')
        .send({ email: USER_EMAIL })
        .expect(202);

      const resendBody = getBody<PendingConfirmationResponseDto>(resendResult);

      expect(resendBody).toMatchObject({
        status: 'success',
        code: 202,
        errors: null,
        data: {
          confirmationRequired: true,
          method: RegistrationConfirmationMethod.MagicLink,
          attemptId,
          expiresInSeconds: 600,
          resendAfterSeconds: 60,
        },
      });
      expect(mailbox.sent).toHaveLength(2);

      const newToken = mailbox.lastMagicLinkToken(USER_EMAIL);
      expect(newToken).not.toBe(oldToken);

      await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ token: oldToken })
        .expect(400);

      const confirmResult = await request(app.getHttpServer())
        .post('/auth/register/confirm')
        .send({ token: newToken })
        .expect(200);

      const confirmBody = getBody<ActiveUserResponseDto>(confirmResult);
      expect(confirmBody).toMatchObject({
        status: 'success',
        code: 200,
        data: {
          email: USER_EMAIL,
          status: 'active',
        },
      });
    });
  });
});
