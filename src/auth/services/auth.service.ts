import { Inject, Injectable } from '@nestjs/common';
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
} from '../dto/register.dto.js';
import {
  ConfirmationAttemptsExceededException,
  ConfirmationDeliveryFailedException,
  InvalidOrExpiredConfirmationException,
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

  async register(
    dto: RegisterDto,
  ): Promise<ActiveUserResponseDto | PendingConfirmationResponseDto> {
    const existingUser = await this.authRepo.findUserByEmail(dto.email);

    if (existingUser) {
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

        return {
          id: user.id,
          email: user.email,
          status: 'active',
        };
      } catch (error) {
        if (isPgUniqueViolation(error)) {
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
        throw new UserAlreadyExistsException(dto.email);
      }
      throw error;
    }

    const { user, challenge } = created;

    const mailPayload: SendRegistrationConfirmationPayload =
      method === RegistrationConfirmationMethod.Otp
        ? {
            to: user.email,
            method: RegistrationConfirmationMethod.Otp,
            code: rawToken,
            expiresInSeconds: CONFIRMATION_TTL_SECONDS,
          }
        : {
            to: user.email,
            method: RegistrationConfirmationMethod.MagicLink,
            link: this.buildMagicLink(rawToken),
            expiresInSeconds: CONFIRMATION_TTL_SECONDS,
          };

    try {
      await this.mailService.sendRegistrationConfirmation(mailPayload);
    } catch {
      throw new ConfirmationDeliveryFailedException();
    }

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
      throw new InvalidOrExpiredConfirmationException(verificationField);
    }

    if (isOtp && challenge.attempts >= MAX_OTP_ATTEMPTS) {
      throw new ConfirmationAttemptsExceededException();
    }

    if (challenge.consumed_at !== null) {
      throw new InvalidOrExpiredConfirmationException(verificationField);
    }

    if (challenge.expires_at.getTime() <= Date.now()) {
      throw new InvalidOrExpiredConfirmationException(verificationField);
    }

    const isVerified = this.confirmationRegistrationService.verifyHash(
      incomingHash,
      challenge.secret_hash,
    );

    if (!isVerified) {
      if (isOtp) {
        const shouldConsume = challenge.attempts + 1 >= MAX_OTP_ATTEMPTS;

        await this.authRepo.incrementChallengeAttempt(
          challenge.id,
          challenge.attempts,
          shouldConsume,
        );
      }

      throw new InvalidOrExpiredConfirmationException(verificationField);
    }

    const activatedUser = await this.authRepo.activateUserAndConsumeAttempt(
      challenge.user_id,
    );

    if (!activatedUser)
      throw new InvalidOrExpiredConfirmationException(verificationField);

    return {
      id: activatedUser.id,
      email: activatedUser.email,
      status: 'active',
    };
  }
}
