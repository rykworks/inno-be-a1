import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import { AuthController } from './auth.controller.js';
import { AuthRepository } from './repositories/auth.repository.js';
import { AuthService } from './services/auth.service.js';
import { ConfirmationRegistrationService } from './services/confirmationRegistration.service.js';
import { PasswordService } from './services/password.service.js';

@Module({
  imports: [MailModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthRepository,
    PasswordService,
    ConfirmationRegistrationService,
  ],
})
export class AuthModule {}
