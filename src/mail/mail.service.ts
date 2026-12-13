import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';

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
  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
  ) {
    const host = this.configService.getOrThrow<string>('SMTP_HOST');
    const port = Number(this.configService.getOrThrow<number>('SMTP_PORT'));

    this.from = this.configService.getOrThrow<string>('SMTP_FROM');

    this.transporter = nodemailer.createTransport({
      host,
      port,
    });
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
