import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MailService,
  SendRegistrationConfirmationPayload,
} from '../../mail/mail.service.js';
import {
  ActiveUserResponseDto,
  PendingConfirmationResponseDto,
  RegistrationConfirmationMethod,
} from '../dto/auth-responses.dto.js';
import type { RegisterDto } from '../dto/register.dto.js';
import {
  ConfirmationDeliveryFailedException,
  UserAlreadyExistsException,
} from '../exceptions/auth.exceptions.js';
import { AuthRepository } from '../repositories/auth.repository.js';
import { ConfirmationRegistrationService } from './confirmationRegistration.service.js';
import { PasswordService } from './password.service.js';

const CONFIRMATION_TTL_SECONDS = 600; // 10 min = 600s
const RESEND_COOLDOWN_SECONDS = 60;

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
    const method =
      this.configService.getOrThrow<RegistrationConfirmationMethod>(
        'REGISTRATION_CONFIRMATION_METHOD',
      );

    return method === RegistrationConfirmationMethod.Otp
      ? RegistrationConfirmationMethod.Otp
      : RegistrationConfirmationMethod.MagicLink;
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
    }

    const user = await this.authRepo.createUser({
      email: dto.email,
      passwordHash,
      status: 'pending',
    });

    const method = this.getConfirmationMethod();
    const rawToken =
      method === RegistrationConfirmationMethod.Otp
        ? this.confirmationRegistrationService.generateOtp()
        : this.confirmationRegistrationService.generateMagiLink();
    const secretHash = this.confirmationRegistrationService.hash(rawToken);

    const now = new Date();
    const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_SECONDS * 1000);

    const registrationChallenge =
      await this.authRepo.createRegistrationChallenge({
        user_id: user.id,
        method,
        secret_hash: secretHash,
        expires_at: expiresAt,
        last_sent_at: now,
      });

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
      attemptId: registrationChallenge.id,
      expiresInSeconds: CONFIRMATION_TTL_SECONDS,
      resendAfterSeconds: RESEND_COOLDOWN_SECONDS,
    };
  }
}
