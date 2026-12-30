import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isPgUniqueViolation } from '../../common/utils/db-error.util.js';
import {
  MailService,
  SendRegistrationConfirmationPayload,
} from '../../mail/mail.service.js';
import {
  ActiveUserResponseDto,
  PendingConfirmationResponseDto,
  RegistrationConfirmationMethod,
} from '../dto/auth-responses.dto.js';
import type {
  ConfirmRegistrationDto,
  RegisterDto,
  ResendConfirmationDto,
} from '../dto/register.dto.js';
import {
  ConfirmationAttemptsExceededException,
  ConfirmationDeliveryFailedException,
  InvalidOrExpiredConfirmationException,
  ResendCooldownException,
  UserAlreadyExistsException,
} from '../exceptions/auth.exceptions.js';
import { AuthRepository } from '../repositories/auth.repository.js';
import { ConfirmationRegistrationService } from './confirmationRegistration.service.js';
import { PasswordService } from './password.service.js';

const CONFIRMATION_TTL_SECONDS = 600; // 10 min = 600s
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_OTP_ATTEMPTS = 5;

@Injectable()
export class AuthService {
  constructor(
    @Inject(AuthRepository) private readonly authRepo: AuthRepository,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(ConfirmationRegistrationService)
    private readonly confirmationRegistrationService: ConfirmationRegistrationService,
    @Inject(MailService) private readonly mailService: MailService,
    @Inject(ConfigService) private readonly configService: ConfigService,
  ) {}

  private readonly logger = new Logger(AuthService.name);

  private isConfirmationRequired(): boolean {
    return this.configService.getOrThrow<boolean>(
      'REGISTRATION_CONFIRMATION_REQUIRED',
    );
  }

  private getConfirmationMethod(): RegistrationConfirmationMethod {
    return this.configService.getOrThrow<RegistrationConfirmationMethod>(
      'REGISTRATION_CONFIRMATION_METHOD',
    );
  }

  private buildMagicLink(rawToken: string): string {
    const appUrl = this.configService.getOrThrow<string>('APP_URL');

    const url = new URL('/auth/register/confirm', appUrl);
    url.hash = `#token=${rawToken}`;

    return url.toString();
  }

  private async sendConfirmationEmail(
    email: string,
    method: RegistrationConfirmationMethod,
    rawToken: string,
  ) {
    const mailPayload: SendRegistrationConfirmationPayload =
      method === RegistrationConfirmationMethod.Otp
        ? {
            to: email,
            method: RegistrationConfirmationMethod.Otp,
            code: rawToken,
            expiresInSeconds: CONFIRMATION_TTL_SECONDS,
          }
        : {
            to: email,
            method: RegistrationConfirmationMethod.MagicLink,
            link: this.buildMagicLink(rawToken),
            expiresInSeconds: CONFIRMATION_TTL_SECONDS,
          };

    try {
      await this.mailService.sendRegistrationConfirmation(mailPayload);
      this.logger.log('Confirmation email sent', { email, method });
    } catch {
      this.logger.warn('Confirmation email delivery failed', {
        email,
        method,
      });
      throw new ConfirmationDeliveryFailedException();
    }
  }

  async register(
    dto: RegisterDto,
  ): Promise<ActiveUserResponseDto | PendingConfirmationResponseDto> {
    const existingUser = await this.authRepo.findUserByEmail(dto.email);

    if (existingUser) {
      this.logger.warn('Registration rejected: email already exists', {
        email: dto.email,
      });
      throw new UserAlreadyExistsException(dto.email);
    }
    const passwordHash = await this.passwordService.hash(dto.password);

    if (!this.isConfirmationRequired()) {
      try {
        const user = await this.authRepo.createUser({
          email: dto.email,
          passwordHash,
          status: 'active',
        });

        this.logger.log('User register without confirmation', {
          userId: user.id,
          email: user.email,
        });

        return {
          id: user.id,
          email: user.email,
          status: 'active',
        };
      } catch (error) {
        if (isPgUniqueViolation(error)) {
          this.logger.warn('Registration rejected: email already exists', {
            email: dto.email,
          });
          throw new UserAlreadyExistsException(dto.email);
        }
        throw error;
      }
    }

    const method = this.getConfirmationMethod();
    const rawToken =
      method === RegistrationConfirmationMethod.Otp
        ? this.confirmationRegistrationService.generateOtp()
        : this.confirmationRegistrationService.generateMagicLink();
    const secretHash = this.confirmationRegistrationService.hash(rawToken);

    const lastSentAt = new Date();
    const expiresAt = new Date(
      lastSentAt.getTime() + CONFIRMATION_TTL_SECONDS * 1000,
    );

    let created: Awaited<
      ReturnType<AuthRepository['createPendingUserWithChallenge']>
    >;
    try {
      created = await this.authRepo.createPendingUserWithChallenge({
        email: dto.email,
        passwordHash,
        method,
        secretHash,
        lastSentAt,
        expiresAt,
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        this.logger.warn('Registration rejected: email already exists', {
          email: dto.email,
        });
        throw new UserAlreadyExistsException(dto.email);
      }
      throw error;
    }

    const { user, challenge } = created;

    await this.sendConfirmationEmail(user.email, method, rawToken);

    this.logger.log('User register in pending state', {
      userId: user.id,
      email: user.email,
      method,
      attemptId: challenge.id,
    });

    return {
      confirmationRequired: true,
      method,
      attemptId: challenge.id,
      expiresInSeconds: CONFIRMATION_TTL_SECONDS,
      resendAfterSeconds: RESEND_COOLDOWN_SECONDS,
    };
  }

  async confirmRegistration(
    dto: ConfirmRegistrationDto,
  ): Promise<ActiveUserResponseDto> {
    const isOtp = 'attemptId' in dto;
    const verificationField = isOtp ? 'code' : 'token';
    const incomingHash = this.confirmationRegistrationService.hash(
      isOtp ? dto.code : dto.token,
    );
    const expectedMethod = isOtp
      ? RegistrationConfirmationMethod.Otp
      : RegistrationConfirmationMethod.MagicLink;

    const challenge = isOtp
      ? await this.authRepo.findChallengeById(dto.attemptId)
      : await this.authRepo.findChallengeBySecretHash(incomingHash);

    if (!challenge || challenge.method !== expectedMethod) {
      this.logger.warn('Registration confirmation failed', {
        method: expectedMethod,
        attemptId: isOtp ? dto.attemptId : undefined,
        reason: 'challenge_not_found_or_method_mismatch',
      });
      throw new InvalidOrExpiredConfirmationException(verificationField);
    }

    if (isOtp && challenge.attempts >= MAX_OTP_ATTEMPTS) {
      this.logger.warn('Registration confirmation blocked', {
        userId: challenge.user_id,
        method: expectedMethod,
        attemptId: challenge.id,
        reason: 'max_attempts_exceeded',
      });
      throw new ConfirmationAttemptsExceededException();
    }

    if (challenge.consumed_at !== null) {
      this.logger.warn('Registration confirmation failed', {
        userId: challenge.user_id,
        method: expectedMethod,
        attemptId: challenge.id,
        reason: 'already_consumed',
      });
      throw new InvalidOrExpiredConfirmationException(verificationField);
    }

    if (challenge.expires_at.getTime() <= Date.now()) {
      this.logger.warn('Registration confirmation failed', {
        userId: challenge.user_id,
        method: expectedMethod,
        attemptId: challenge.id,
        reason: 'expired',
      });
      throw new InvalidOrExpiredConfirmationException(verificationField);
    }

    const isVerified = this.confirmationRegistrationService.verifyHash(
      incomingHash,
      challenge.secret_hash,
    );

    if (!isVerified) {
      if (isOtp) {
        const updatedChallenge = await this.authRepo.incrementChallengeAttempt(
          challenge.id,
          MAX_OTP_ATTEMPTS,
        );

        if (!updatedChallenge) {
          const latestChallenge = await this.authRepo.findChallengeById(
            challenge.id,
          );

          if (latestChallenge && latestChallenge.attempts >= MAX_OTP_ATTEMPTS) {
            this.logger.warn('Registration confirmation blocked', {
              userId: challenge.user_id,
              method: expectedMethod,
              attemptId: challenge.id,
              reason: 'max_attempts_exceeded',
            });
            throw new ConfirmationAttemptsExceededException();
          }

          this.logger.warn('Registration confirmation failed', {
            userId: challenge.user_id,
            method: expectedMethod,
            attemptId: challenge.id,
            reason: 'concurrent_attempt_update',
          });
          throw new InvalidOrExpiredConfirmationException(verificationField);
        }

        this.logger.warn('Registration confirmation failed', {
          userId: challenge.user_id,
          method: expectedMethod,
          attemptId: challenge.id,
          attempts: updatedChallenge.attempts,
          reason: 'invalid_secret',
        });
        throw new InvalidOrExpiredConfirmationException(verificationField);
      }

      this.logger.warn('Registration confirmation failed', {
        userId: challenge.user_id,
        method: expectedMethod,
        attemptId: challenge.id,
        reason: 'invalid_secret',
      });
      throw new InvalidOrExpiredConfirmationException(verificationField);
    }

    const activatedUser = await this.authRepo.activateUserAndConsumeAttempt(
      challenge.id,
      incomingHash,
    );

    if (!activatedUser) {
      this.logger.warn('Registration confirmation failed', {
        userId: challenge.user_id,
        method: expectedMethod,
        attemptId: challenge.id,
        reason: 'concurrent_consumption',
      });
      throw new InvalidOrExpiredConfirmationException(verificationField);
    }

    this.logger.log('Registration confirmed', {
      userId: activatedUser.id,
      email: activatedUser.email,
      method: expectedMethod,
      attemptId: challenge.id,
    });

    return {
      id: activatedUser.id,
      email: activatedUser.email,
      status: 'active',
    };
  }

  async resendConfirmationRegistration(
    dto: ResendConfirmationDto,
  ): Promise<PendingConfirmationResponseDto> {
    const user = await this.authRepo.findUserWithChallengeByEmail(dto.email);

    if (!user || user.status !== 'pending' || !user.registrationChallenge) {
      this.logger.warn('Confirmation resend rejected', {
        email: dto.email,
        reason: 'no_pending_registration',
      });
      throw new InvalidOrExpiredConfirmationException('email');
    }

    const lastSentAt = new Date(
      user.registrationChallenge.last_sent_at,
    ).getTime();
    const resendAvailableAt = lastSentAt + RESEND_COOLDOWN_SECONDS * 1000;
    const remainMs = resendAvailableAt - Date.now();

    if (remainMs > 0) {
      const retryAfter = Math.ceil(remainMs / 1000);

      this.logger.warn('Confirmation resend rejected', {
        userId: user.id,
        email: user.email,
        retryAfterSeconds: retryAfter,
        reason: 'cooldown_active',
      });

      throw new ResendCooldownException(retryAfter);
    }

    const confirmationMethod =
      user.registrationChallenge.method === RegistrationConfirmationMethod.Otp
        ? RegistrationConfirmationMethod.Otp
        : RegistrationConfirmationMethod.MagicLink;

    const newRawToken =
      confirmationMethod === RegistrationConfirmationMethod.Otp
        ? this.confirmationRegistrationService.generateOtp()
        : this.confirmationRegistrationService.generateMagicLink();

    const newSecretHash =
      this.confirmationRegistrationService.hash(newRawToken);

    const newLastSentAt = new Date();
    const newExpiresAt = new Date(
      newLastSentAt.getTime() + CONFIRMATION_TTL_SECONDS * 1000,
    );

    const updatedChallenge = await this.authRepo.refreshRegistrationChallenge({
      id: user.registrationChallenge.id,
      previousLastSentAt: user.registrationChallenge.last_sent_at,
      resendAllowedBefore: new Date(
        newLastSentAt.getTime() - RESEND_COOLDOWN_SECONDS * 1000,
      ),
      method: confirmationMethod,
      secretHash: newSecretHash,
      lastSentAt: newLastSentAt,
      expiresAt: newExpiresAt,
    });

    if (!updatedChallenge) {
      this.logger.warn('Confirmation resend rejected', {
        userId: user.id,
        email: user.email,
        retryAfterSeconds: RESEND_COOLDOWN_SECONDS,
        reason: 'cooldown_active',
      });
      throw new ResendCooldownException(RESEND_COOLDOWN_SECONDS);
    }

    await this.sendConfirmationEmail(
      user.email,
      confirmationMethod,
      newRawToken,
    );

    this.logger.log('Registration confirmation resent', {
      userId: user.id,
      email: user.email,
      method: confirmationMethod,
      attemptId: updatedChallenge.id,
    });

    return {
      confirmationRequired: true,
      method: confirmationMethod,
      attemptId: user.registrationChallenge.id,
      expiresInSeconds: CONFIRMATION_TTL_SECONDS,
      resendAfterSeconds: RESEND_COOLDOWN_SECONDS,
    };
  }
}
