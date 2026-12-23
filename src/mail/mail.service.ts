import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Transporter } from 'nodemailer';

export const MAIL_TRANSPORTER = Symbol('MAIL_TRANSPORTER');

export type SendRegistrationConfirmationPayload =
  | {
      to: string;
      method: 'otp';
      code: string;
      expiresInSeconds: number;
    }
  | {
      to: string;
      method: 'magic_link';
      link: string;
      expiresInSeconds: number;
    };

@Injectable()
export class MailService {
  private readonly from: string;

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(MAIL_TRANSPORTER) private readonly transporter: Transporter,
  ) {
    this.from = this.configService.getOrThrow<string>('SMTP_FROM');
  }

  async sendRegistrationConfirmation(
    payload: SendRegistrationConfirmationPayload,
  ) {
    const ttlMinutes = Math.floor(payload.expiresInSeconds / 60);

    if (payload.method === 'otp') {
      await this.transporter.sendMail({
        from: this.from,
        to: payload.to,
        subject: 'Registration confirmation code',
        text: `Your confirmation code is: ${payload.code}. It expires in ${ttlMinutes} minutes`,
        html: `<p>Your confirmation code is: <strong>${payload.code}</strong></p><p>It expires in ${ttlMinutes} minutes.</p>`,
      });

      return;
    }

    await this.transporter.sendMail({
      from: this.from,
      to: payload.to,
      subject: 'Confirm your registration',
      text: `Click the link to confirm your registration: ${payload.link}. The link expires in ${ttlMinutes} minutes.`,
      html: `<p>Click the <a href="${payload.link}">link</a> to confirm your registration.</p><p>The link expires in ${ttlMinutes} minutes.</p>`,
    });
  }
}
