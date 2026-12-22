import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';
import { MAIL_TRANSPORTER, MailService } from './mail.service.js';

@Module({
  providers: [
    {
      provide: MAIL_TRANSPORTER,
      inject: [ConfigService],
      useFactory: (configService: ConfigService): Transporter => {
        const host = configService.getOrThrow<string>('SMTP_HOST');
        const port = Number(configService.getOrThrow<number>('SMTP_PORT'));

        return nodemailer.createTransport({ host, port });
      },
    },
    MailService,
  ],
  exports: [MailService],
})
export class MailModule {}
