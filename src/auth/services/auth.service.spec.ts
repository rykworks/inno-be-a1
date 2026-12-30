import { ConfigService } from '@nestjs/config';
import { CapturingLogger, Test, TestingModule } from '@nestjs/testing';
import { MailService } from '../../mail/mail.service.js';
import { RegistrationConfirmationMethod } from '../dto/auth-responses.dto.js';
import {
  ConfirmationAttemptsExceededException,
  ConfirmationDeliveryFailedException,
  InvalidOrExpiredConfirmationException,
  ResendCooldownException,
  UserAlreadyExistsException,
} from '../exceptions/auth.exceptions.js';
import { AuthRepository } from '../repositories/auth.repository.js';
import { AuthService } from './auth.service.js';
import { ConfirmationRegistrationService } from './confirmationRegistration.service.js';
import { PasswordService } from './password.service.js';

const CONFIRMATION_TTL_SECONDS = 600;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_OTP_ATTEMPTS = 5;

const CONFIRMATION_TTL_MS = CONFIRMATION_TTL_SECONDS * 1000;
const RESEND_COOLDOWN_MS = RESEND_COOLDOWN_SECONDS * 1000;

const FIXED_NOW = new Date('2026-12-16T12:00:00.000Z');

const USER_EMAIL = 'test@example.com';
const SECRET_PASSWORD = 'SuperSecretPassword123';
const SECRET_PASSWORD_HASH = '$argon2id$v=19$m=65536,t=3,p=4$hashed_pwd';
const SECRET_OTP = '482910';
const SECRET_WRONG_OTP = '999888';
const SECRET_RESENT_OTP = '739104';
const SECRET_MAGIC_TOKEN = 'a1b2c3d4'.repeat(8);
const SECRET_CHALLENGE_HASH = 'stored_sha256_challenge_secret_hash';
const SECRET_WRONG_HASH = 'wrong_incoming_sha256_hash';
const SECRET_NEW_HASH = 'resent_sha256_challenge_secret_hash';

const SENSITIVE_VALUES = [
  SECRET_PASSWORD,
  SECRET_PASSWORD_HASH,
  SECRET_OTP,
  SECRET_WRONG_OTP,
  SECRET_RESENT_OTP,
  SECRET_MAGIC_TOKEN,
  SECRET_CHALLENGE_HASH,
  SECRET_WRONG_HASH,
  SECRET_NEW_HASH,
  '#token=',
];

type StoredChallenge = NonNullable<
  Awaited<ReturnType<AuthRepository['findChallengeById']>>
>;

type CreatedUser = Awaited<ReturnType<AuthRepository['createUser']>>;

type UserWithChallenge = NonNullable<
  Awaited<ReturnType<AuthRepository['findUserWithChallengeByEmail']>>
>;

function makeChallenge(
  overrides: Partial<StoredChallenge> = {},
): StoredChallenge {
  return {
    id: 'attempt-1',
    user_id: 'user-1',
    method: 'otp',
    secret_hash: SECRET_CHALLENGE_HASH,
    attempts: 0,
    last_sent_at: FIXED_NOW,
    expires_at: new Date(FIXED_NOW.getTime() + CONFIRMATION_TTL_MS),
    consumed_at: null,
    ...overrides,
  };
}

function makeUserWithChallenge(
  overrides: Partial<UserWithChallenge> = {},
): UserWithChallenge {
  const sentAt = new Date(FIXED_NOW.getTime() - RESEND_COOLDOWN_MS);
  return {
    id: 'user-1',
    status: 'pending',
    email: USER_EMAIL as UserWithChallenge['email'],
    registrationChallenge: {
      id: 'attempt-1',
      method: 'otp',
      last_sent_at: sentAt,
      expires_at: new Date(sentAt.getTime() + CONFIRMATION_TTL_MS),
      consumed_at: null,
    },
    ...overrides,
  };
}

describe('AuthService', () => {
  let service: AuthService;
  const logger = new CapturingLogger();

  const authRepoMock = {
    findUserByEmail: vi.fn<AuthRepository['findUserByEmail']>(),
    createUser: vi.fn<AuthRepository['createUser']>(),
    createPendingUserWithChallenge:
      vi.fn<AuthRepository['createPendingUserWithChallenge']>(),
    activateUserAndConsumeAttempt:
      vi.fn<AuthRepository['activateUserAndConsumeAttempt']>(),
    findChallengeById: vi.fn<AuthRepository['findChallengeById']>(),
    findChallengeBySecretHash:
      vi.fn<AuthRepository['findChallengeBySecretHash']>(),
    incrementChallengeAttempt:
      vi.fn<AuthRepository['incrementChallengeAttempt']>(),
    findUserWithChallengeByEmail:
      vi.fn<AuthRepository['findUserWithChallengeByEmail']>(),
    refreshRegistrationChallenge:
      vi.fn<AuthRepository['refreshRegistrationChallenge']>(),
  };

  const passwordServiceMock = {
    hash: vi.fn<PasswordService['hash']>(),
  };

  const confirmationServiceMock = {
    generateOtp: vi.fn<ConfirmationRegistrationService['generateOtp']>(),
    generateMagicLink:
      vi.fn<ConfirmationRegistrationService['generateMagicLink']>(),
    hash: vi.fn<ConfirmationRegistrationService['hash']>(),
    verifyHash: vi.fn<ConfirmationRegistrationService['verifyHash']>(),
  };

  const mailServiceMock = {
    sendRegistrationConfirmation:
      vi.fn<MailService['sendRegistrationConfirmation']>(),
  };

  const configValues: Record<string, unknown> = {};

  const configServiceMock = {
    getOrThrow: vi.fn<(key: string) => unknown>(),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: AuthRepository, useValue: authRepoMock },
        { provide: PasswordService, useValue: passwordServiceMock },
        {
          provide: ConfirmationRegistrationService,
          useValue: confirmationServiceMock,
        },
        { provide: MailService, useValue: mailServiceMock },
        { provide: ConfigService, useValue: configServiceMock },
      ],
    })
      .setLogger(logger)
      .compile();

    service = moduleRef.get<AuthService>(AuthService);
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    vi.resetAllMocks();
    logger.clear();

    configValues.REGISTRATION_CONFIRMATION_REQUIRED = true;
    configValues.REGISTRATION_CONFIRMATION_METHOD =
      RegistrationConfirmationMethod.Otp;
    configValues.APP_URL = 'http://localhost:3000';

    configServiceMock.getOrThrow.mockImplementation(
      (key: string) => configValues[key],
    );
  });

  afterEach(() => {
    vi.useRealTimers();

    logger.assertNotLogged((entry) => {
      const dump = JSON.stringify({
        message: entry.message,
        params: entry.params,
        stack: entry.stack,
        error: entry.error?.message,
      });

      return SENSITIVE_VALUES.some((secret) => dump.includes(secret));
    });
  });

  describe('register', () => {
    const dto = {
      email: USER_EMAIL as CreatedUser['email'],
      password: SECRET_PASSWORD,
    };

    function setupPendingCreationMode(attemptId: string) {
      authRepoMock.findUserByEmail.mockResolvedValue(null);
      passwordServiceMock.hash.mockResolvedValue(SECRET_PASSWORD_HASH);
      confirmationServiceMock.generateOtp.mockReturnValue(SECRET_OTP);
      confirmationServiceMock.generateMagicLink.mockReturnValue(
        SECRET_MAGIC_TOKEN,
      );
      confirmationServiceMock.hash.mockReturnValue(SECRET_CHALLENGE_HASH);
      authRepoMock.createPendingUserWithChallenge.mockResolvedValue({
        user: {
          id: 'user-1',
          email: dto.email,
          status: 'pending',
        },
        challenge: {
          id: attemptId,
          attempts: 0,
          last_sent_at: FIXED_NOW,
          expires_at: new Date(FIXED_NOW.getTime() + CONFIRMATION_TTL_MS),
        },
      });
      mailServiceMock.sendRegistrationConfirmation.mockResolvedValue(undefined);
    }

    it('creates active user immediately when confirmation is disabled', async () => {
      configValues.REGISTRATION_CONFIRMATION_REQUIRED = false;

      authRepoMock.findUserByEmail.mockResolvedValue(null);
      passwordServiceMock.hash.mockResolvedValue(SECRET_PASSWORD_HASH);
      authRepoMock.createUser.mockResolvedValue({
        id: 'user-1',
        email: dto.email,
        status: 'active',
      });

      const result = await service.register(dto);

      expect(authRepoMock.createUser).toHaveBeenCalledWith({
        email: USER_EMAIL,
        passwordHash: SECRET_PASSWORD_HASH,
        status: 'active',
      });

      expect(result).toEqual({
        id: 'user-1',
        email: USER_EMAIL,
        status: 'active',
      });

      expect(
        mailServiceMock.sendRegistrationConfirmation,
      ).not.toHaveBeenCalled();
    });

    it('creates pending user and sends OTP with 10m TTL via email', async () => {
      setupPendingCreationMode('attempt-1');

      const result = await service.register(dto);

      expect(confirmationServiceMock.hash).toHaveBeenCalledWith(SECRET_OTP);

      expect(authRepoMock.createPendingUserWithChallenge).toHaveBeenCalledWith({
        email: USER_EMAIL,
        passwordHash: SECRET_PASSWORD_HASH,
        method: RegistrationConfirmationMethod.Otp,
        secretHash: SECRET_CHALLENGE_HASH,
        lastSentAt: FIXED_NOW,
        expiresAt: new Date(FIXED_NOW.getTime() + CONFIRMATION_TTL_MS),
      });

      expect(mailServiceMock.sendRegistrationConfirmation).toHaveBeenCalledWith(
        {
          to: USER_EMAIL,
          method: RegistrationConfirmationMethod.Otp,
          code: SECRET_OTP,
          expiresInSeconds: CONFIRMATION_TTL_SECONDS,
        },
      );

      expect(result).toEqual({
        confirmationRequired: true,
        method: RegistrationConfirmationMethod.Otp,
        attemptId: 'attempt-1',
        expiresInSeconds: CONFIRMATION_TTL_SECONDS,
        resendAfterSeconds: RESEND_COOLDOWN_SECONDS,
      });
    });

    it('creates pending user with magic_link and sends via email', async () => {
      configValues.REGISTRATION_CONFIRMATION_METHOD =
        RegistrationConfirmationMethod.MagicLink;

      setupPendingCreationMode('attempt-2');

      const result = await service.register(dto);

      expect(confirmationServiceMock.generateMagicLink).toHaveBeenCalledTimes(
        1,
      );
      expect(confirmationServiceMock.generateOtp).not.toHaveBeenCalled();

      expect(confirmationServiceMock.hash).toHaveBeenCalledWith(
        SECRET_MAGIC_TOKEN,
      );

      expect(authRepoMock.createPendingUserWithChallenge).toHaveBeenCalledWith({
        email: USER_EMAIL,
        passwordHash: SECRET_PASSWORD_HASH,
        method: RegistrationConfirmationMethod.MagicLink,
        secretHash: SECRET_CHALLENGE_HASH,
        lastSentAt: FIXED_NOW,
        expiresAt: new Date(FIXED_NOW.getTime() + CONFIRMATION_TTL_MS),
      });

      expect(mailServiceMock.sendRegistrationConfirmation).toHaveBeenCalledWith(
        {
          to: USER_EMAIL,
          method: RegistrationConfirmationMethod.MagicLink,
          link: `http://localhost:3000/auth/register/confirm#token=${SECRET_MAGIC_TOKEN}`,
          expiresInSeconds: CONFIRMATION_TTL_SECONDS,
        },
      );

      expect(result).toEqual({
        confirmationRequired: true,
        method: RegistrationConfirmationMethod.MagicLink,
        attemptId: 'attempt-2',
        expiresInSeconds: CONFIRMATION_TTL_SECONDS,
        resendAfterSeconds: RESEND_COOLDOWN_SECONDS,
      });
    });

    it('rejects duplicate email before password hashing', async () => {
      authRepoMock.findUserByEmail.mockResolvedValue({
        id: 'user-1',
        email: dto.email,
        status: 'active',
      });

      await expect(service.register(dto)).rejects.toThrow(
        UserAlreadyExistsException,
      );

      expect(passwordServiceMock.hash).not.toHaveBeenCalled();
    });

    it.for([
      { mode: 'direct active user creation', confirmationRequired: false },
      { mode: 'pending creation with challenge', confirmationRequired: true },
    ])(
      'maps Postgresql unique violation in $mode into UserAlreadyExistsException (race condition case)',
      async ({ confirmationRequired }) => {
        configValues.REGISTRATION_CONFIRMATION_REQUIRED = confirmationRequired;

        setupPendingCreationMode('attempt-4');

        const pgUniqueError = Object.assign(new Error('duplicate key value'), {
          sqlState: '23505',
          cause: { sqlState: '23505' },
        });

        authRepoMock.createUser.mockRejectedValue(pgUniqueError);
        authRepoMock.createPendingUserWithChallenge.mockRejectedValue(
          pgUniqueError,
        );

        await expect(service.register(dto)).rejects.toThrow(
          UserAlreadyExistsException,
        );
        expect(
          mailServiceMock.sendRegistrationConfirmation,
        ).not.toHaveBeenCalled();
      },
    );

    it('throws ConfirmationDeliveryFailedException when SMTP fails', async () => {
      setupPendingCreationMode('attempt-5');
      mailServiceMock.sendRegistrationConfirmation.mockRejectedValue(
        new Error('SMTP connestion declined'),
      );

      await expect(service.register(dto)).rejects.toThrow(
        ConfirmationDeliveryFailedException,
      );
    });
  });

  describe('confirmRegistration', () => {
    const activatedUser = {
      id: 'user-1',
      email: USER_EMAIL as CreatedUser['email'],
      status: 'active',
    } satisfies CreatedUser;

    it('activates user via OTP', async () => {
      confirmationServiceMock.hash.mockReturnValue(SECRET_CHALLENGE_HASH);
      authRepoMock.findChallengeById.mockResolvedValue(makeChallenge());
      confirmationServiceMock.verifyHash.mockReturnValue(true);
      authRepoMock.activateUserAndConsumeAttempt.mockResolvedValue(
        activatedUser,
      );

      const result = await service.confirmRegistration({
        attemptId: 'attempt-1',
        code: SECRET_OTP,
      });

      expect(confirmationServiceMock.hash).toHaveBeenCalledWith(SECRET_OTP);
      expect(authRepoMock.findChallengeById).toHaveBeenCalledWith('attempt-1');
      expect(confirmationServiceMock.verifyHash).toHaveBeenCalledWith(
        SECRET_CHALLENGE_HASH,
        SECRET_CHALLENGE_HASH,
      );
      expect(authRepoMock.activateUserAndConsumeAttempt).toHaveBeenCalledWith(
        'attempt-1',
        SECRET_CHALLENGE_HASH,
      );

      expect(result).toEqual({
        id: 'user-1',
        email: USER_EMAIL,
        status: 'active',
      });
    });

    it('activates user via magic_link', async () => {
      confirmationServiceMock.hash.mockReturnValue(SECRET_CHALLENGE_HASH);
      authRepoMock.findChallengeBySecretHash.mockResolvedValue(
        makeChallenge({ method: 'magic_link' }),
      );
      confirmationServiceMock.verifyHash.mockReturnValue(true);
      authRepoMock.activateUserAndConsumeAttempt.mockResolvedValue(
        activatedUser,
      );

      const result = await service.confirmRegistration({
        token: SECRET_MAGIC_TOKEN,
      });

      expect(confirmationServiceMock.hash).toHaveBeenCalledWith(
        SECRET_MAGIC_TOKEN,
      );
      expect(authRepoMock.findChallengeBySecretHash).toHaveBeenCalledWith(
        SECRET_CHALLENGE_HASH,
      );
      expect(authRepoMock.activateUserAndConsumeAttempt).toHaveBeenCalledWith(
        'attempt-1',
        SECRET_CHALLENGE_HASH,
      );

      expect(result).toEqual({
        id: 'user-1',
        email: USER_EMAIL,
        status: 'active',
      });
    });

    it.for([
      { scenario: 'challenge is missing', challenge: null },
      {
        scenario: 'challenge method does not match payload',
        challenge: makeChallenge({ method: 'magic_link' }),
      },
      {
        scenario: 'challenge was already consumed',
        challenge: makeChallenge({ consumed_at: FIXED_NOW }),
      },
      {
        scenario: 'challenge already expires',
        challenge: makeChallenge({ expires_at: FIXED_NOW }),
      },
    ])('rejects chalenge with $scenario', async ({ challenge }) => {
      confirmationServiceMock.hash.mockReturnValue(SECRET_CHALLENGE_HASH);
      authRepoMock.findChallengeById.mockResolvedValue(challenge);

      await expect(
        service.confirmRegistration({
          attemptId: 'attempt-1',
          code: SECRET_OTP,
        }),
      ).rejects.toThrow(InvalidOrExpiredConfirmationException);

      expect(confirmationServiceMock.verifyHash).not.toHaveBeenCalled();
      expect(authRepoMock.activateUserAndConsumeAttempt).not.toHaveBeenCalled();
    });

    it('blocks OTP confirmation when MAX_ATTEMPTS reached', async () => {
      confirmationServiceMock.hash.mockReturnValue(SECRET_CHALLENGE_HASH);
      authRepoMock.findChallengeById.mockResolvedValue(
        makeChallenge({ attempts: MAX_OTP_ATTEMPTS }),
      );

      await expect(
        service.confirmRegistration({
          attemptId: 'attempt-1',
          code: SECRET_OTP,
        }),
      ).rejects.toThrow(ConfirmationAttemptsExceededException);

      expect(authRepoMock.incrementChallengeAttempt).not.toHaveBeenCalled();
      expect(authRepoMock.activateUserAndConsumeAttempt).not.toHaveBeenCalled();
    });

    it('rejects confirmation when concurent activation returns null on concurent request', async () => {
      confirmationServiceMock.hash.mockReturnValue(SECRET_CHALLENGE_HASH);
      authRepoMock.findChallengeById.mockResolvedValue(makeChallenge());
      confirmationServiceMock.verifyHash.mockReturnValue(true);
      authRepoMock.activateUserAndConsumeAttempt.mockResolvedValue(null);

      await expect(
        service.confirmRegistration({
          attemptId: 'attempt-1',
          code: SECRET_OTP,
        }),
      ).rejects.toThrow(InvalidOrExpiredConfirmationException);
    });

    it('atomically increments attempts when OTP is wrong', async () => {
      confirmationServiceMock.hash.mockReturnValue(SECRET_WRONG_HASH);
      authRepoMock.findChallengeById.mockResolvedValue(
        makeChallenge({ attempts: 1 }),
      );
      confirmationServiceMock.verifyHash.mockReturnValue(false);
      authRepoMock.incrementChallengeAttempt.mockResolvedValue({
        id: 'attempt-1',
        attempts: 2,
        consumed_at: null,
      });

      await expect(
        service.confirmRegistration({
          attemptId: 'attempt-1',
          code: SECRET_WRONG_OTP,
        }),
      ).rejects.toThrow(InvalidOrExpiredConfirmationException);
      expect(authRepoMock.incrementChallengeAttempt).toHaveBeenCalledWith(
        'attempt-1',
        MAX_OTP_ATTEMPTS,
      );
      logger.assertLogged({
        level: 'warn',
        context: AuthService.name,
        message: 'Registration confirmation failed',
        params: {
          userId: 'user-1',
          method: RegistrationConfirmationMethod.Otp,
          attemptId: 'attempt-1',
          attempts: 2,
          reason: 'invalid_secret',
        },
      });

      expect(authRepoMock.activateUserAndConsumeAttempt).not.toHaveBeenCalled();
    });
    it('blocks wrong OTP when concurrent attempts exhaust the limit', async () => {
      confirmationServiceMock.hash.mockReturnValue(SECRET_WRONG_HASH);
      authRepoMock.findChallengeById
        .mockResolvedValueOnce(makeChallenge())
        .mockResolvedValueOnce(
          makeChallenge({
            attempts: MAX_OTP_ATTEMPTS,
            consumed_at: FIXED_NOW,
          }),
        );
      confirmationServiceMock.verifyHash.mockReturnValue(false);
      authRepoMock.incrementChallengeAttempt.mockResolvedValue(null);

      await expect(
        service.confirmRegistration({
          attemptId: 'attempt-1',
          code: SECRET_WRONG_OTP,
        }),
      ).rejects.toThrow(ConfirmationAttemptsExceededException);

      expect(authRepoMock.findChallengeById).toHaveBeenCalledTimes(2);
      logger.assertLogged({
        level: 'warn',
        context: AuthService.name,
        message: 'Registration confirmation blocked',
        params: {
          userId: 'user-1',
          method: RegistrationConfirmationMethod.Otp,
          attemptId: 'attempt-1',
          reason: 'max_attempts_exceeded',
        },
      });
    });

    it('rejects wrong OTP when a concurrent request consumed the challenge', async () => {
      confirmationServiceMock.hash.mockReturnValue(SECRET_WRONG_HASH);
      authRepoMock.findChallengeById
        .mockResolvedValueOnce(makeChallenge())
        .mockResolvedValueOnce(makeChallenge({ consumed_at: FIXED_NOW }));
      confirmationServiceMock.verifyHash.mockReturnValue(false);
      authRepoMock.incrementChallengeAttempt.mockResolvedValue(null);

      await expect(
        service.confirmRegistration({
          attemptId: 'attempt-1',
          code: SECRET_WRONG_OTP,
        }),
      ).rejects.toThrow(InvalidOrExpiredConfirmationException);

      expect(authRepoMock.findChallengeById).toHaveBeenCalledTimes(2);
      logger.assertLogged({
        level: 'warn',
        context: AuthService.name,
        message: 'Registration confirmation failed',
        params: {
          userId: 'user-1',
          method: RegistrationConfirmationMethod.Otp,
          attemptId: 'attempt-1',
          reason: 'concurrent_attempt_update',
        },
      });
    });
  });

  describe('resendConfirmationRegister', () => {
    it('refreshes challenge and resends confirmation after cooldown', async () => {
      authRepoMock.findUserWithChallengeByEmail.mockResolvedValue(
        makeUserWithChallenge(),
      );
      confirmationServiceMock.generateOtp.mockReturnValue(SECRET_RESENT_OTP);
      confirmationServiceMock.hash.mockReturnValue(SECRET_NEW_HASH);
      authRepoMock.refreshRegistrationChallenge.mockResolvedValue({
        id: 'attempt-1',
        method: 'otp',
        last_sent_at: FIXED_NOW,
        expires_at: new Date(FIXED_NOW.getTime() + CONFIRMATION_TTL_MS),
      });
      mailServiceMock.sendRegistrationConfirmation.mockResolvedValue(undefined);

      const result = await service.resendConfirmationRegistration({
        email: USER_EMAIL,
      });

      expect(authRepoMock.refreshRegistrationChallenge).toHaveBeenCalledWith({
        id: 'attempt-1',
        previousLastSentAt: new Date(FIXED_NOW.getTime() - RESEND_COOLDOWN_MS),
        resendAllowedBefore: new Date(FIXED_NOW.getTime() - RESEND_COOLDOWN_MS),
        method: RegistrationConfirmationMethod.Otp,
        secretHash: SECRET_NEW_HASH,
        lastSentAt: FIXED_NOW,
        expiresAt: new Date(FIXED_NOW.getTime() + CONFIRMATION_TTL_MS),
      });

      expect(mailServiceMock.sendRegistrationConfirmation).toHaveBeenCalledWith(
        {
          to: USER_EMAIL,
          method: RegistrationConfirmationMethod.Otp,
          code: SECRET_RESENT_OTP,
          expiresInSeconds: CONFIRMATION_TTL_SECONDS,
        },
      );
      expect(result).toEqual({
        confirmationRequired: true,
        method: RegistrationConfirmationMethod.Otp,
        attemptId: 'attempt-1',
        expiresInSeconds: CONFIRMATION_TTL_SECONDS,
        resendAfterSeconds: RESEND_COOLDOWN_SECONDS,
      });
    });

    it('rejects resend with ResendCooldownException when 60s cooldown is active', async () => {
      const sent15sAgo = new Date(FIXED_NOW.getTime() - 15_000);

      authRepoMock.findUserWithChallengeByEmail.mockResolvedValue(
        makeUserWithChallenge({
          registrationChallenge: {
            id: 'attempt-1',
            method: 'otp',
            last_sent_at: sent15sAgo,
            expires_at: new Date(sent15sAgo.getTime() + CONFIRMATION_TTL_MS),
            consumed_at: null,
          },
        }),
      );

      await expect(
        service.resendConfirmationRegistration({ email: USER_EMAIL }),
      ).rejects.toThrow(ResendCooldownException);

      expect(authRepoMock.refreshRegistrationChallenge).not.toHaveBeenCalled();
      expect(
        mailServiceMock.sendRegistrationConfirmation,
      ).not.toHaveBeenCalled();
    });

    it.for([
      { scenario: 'user does not exist', user: null },
      {
        scenario: 'user is already active',
        user: makeUserWithChallenge({
          status: 'active',
          registrationChallenge: null,
        }),
      },
    ])('rejects resend when $scenario', async ({ user }) => {
      authRepoMock.findUserWithChallengeByEmail.mockResolvedValue(user);

      await expect(
        service.resendConfirmationRegistration({ email: USER_EMAIL }),
      ).rejects.toThrow(InvalidOrExpiredConfirmationException);
    });
  });
});
