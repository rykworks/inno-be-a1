import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

@Injectable()
export class ConfirmationRegistrationService {
  private readonly hmacSecret: string;

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {
    this.hmacSecret = this.config.getOrThrow<string>('HMAC_SECRET');
  }

  generateOtp(length = 6) {
    return randomInt(0, 10 ** length)
      .toString()
      .padStart(length, '0');
  }

  generateMagiLink(): string {
    return randomBytes(32).toString('hex');
  }

  hash(value: string) {
    return createHmac('sha256', this.hmacSecret).update(value).digest('hex');
  }

  verifyHash(incoming: string, storedHash: string) {
    const requested = Buffer.from(this.hash(incoming), 'hex');
    const stored = Buffer.from(storedHash, 'hex');

    return (
      requested.length === stored.length && timingSafeEqual(requested, stored)
    );
  }
}
