import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';

type UserStatus = 'pending' | 'active';
type ChallengeType = 'otp' | 'magic_link';

interface CreateUserParams {
  email: string;
  passwordHash: string;
  status: UserStatus;
}

interface CreateRegistrationChallengeParams {
  user_id: string;
  method: ChallengeType;
  secret_hash: string;
  expires_at: Date;
  last_sent_at: Date;
}

@Injectable()
export class AuthRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  findUserById(id: string) {
    return this.prisma.db.orm.public.User.select('id', 'email', 'status')
      .whereUnique({ id })
      .first();
  }

  findUserByEmail(email: string) {
    return this.prisma.db.orm.public.User.select('id', 'email', 'status')
      .whereUnique({ email })
      .first();
  }

  createUser({ email, passwordHash, status }: CreateUserParams) {
    return this.prisma.db.orm.public.User.select(
      'id',
      'email',
      'status',
    ).create({ email, password_hash: passwordHash, status });
  }

  activateUser(id: string) {
    return this.prisma.db.orm.public.User.whereUnique({ id }).update({
      status: 'active',
    });
  }

  createRegistrationChallenge({
    user_id,
    method,
    secret_hash,
    expires_at,
    last_sent_at,
  }: CreateRegistrationChallengeParams) {
    return this.prisma.db.orm.public.RegistrationChallenge.select(
      'id',
      'last_sent_at',
      'expires_at',
      'attempts',
    ).create({
      user_id,
      method,
      secret_hash,
      last_sent_at,
      expires_at,
      attempts: 0,
    });
  }

  findChallengeById(id: string) {
    return this.prisma.db.orm.public.RegistrationChallenge.select(
      'id',
      'user_id',
      'method',
      'secret_hash',
      'attempts',
      'last_sent_at',
      'expires_at',
      'consumed_at',
    )
      .whereUnique({ id })
      .first();
  }

  findChallengeBySecretHash(hash: string) {
    return this.prisma.db.orm.public.RegistrationChallenge.select(
      'id',
      'user_id',
      'attempts',
      'last_sent_at',
      'expires_at',
      'consumed_at',
    )
      .where({ secret_hash: hash })
      .first();
  }

  incrementChallengeAttempts(id: string, currentAttemptsCount: number) {
    return this.prisma.db.orm.public.RegistrationChallenge.select('attempts')
      .whereUnique({ id })
      .update({ attempts: currentAttemptsCount + 1 });
  }
}
