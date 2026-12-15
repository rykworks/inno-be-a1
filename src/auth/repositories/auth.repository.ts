import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';

type UserStatus = 'pending' | 'active';
type ChallengeType = 'otp' | 'magic_link';

interface CreateUserParams {
  email: string;
  passwordHash: string;
  status: UserStatus;
}

interface CreatePendingUserWithChallenge {
  email: string;
  passwordHash: string;
  method: ChallengeType;
  secretHash: string;
  expiresAt: Date;
  lastSentAt: Date;
}

interface RefreshRegistrationChallengeParams {
  id: string;
  method: ChallengeType;
  secretHash: string;
  lastSentAt: Date;
  expiresAt: Date;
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

  createPendingUserWithChallenge(params: CreatePendingUserWithChallenge) {
    return this.prisma.db.transaction(async (tx) => {
      const user = await tx.orm.public.User.select(
        'id',
        'email',
        'status',
      ).create({
        email: params.email,
        password_hash: params.passwordHash,
        status: 'pending',
      });

      const challenge = await tx.orm.public.RegistrationChallenge.select(
        'id',
        'last_sent_at',
        'expires_at',
        'attempts',
      ).create({
        user_id: user.id,
        method: params.method,
        secret_hash: params.secretHash,
        last_sent_at: params.lastSentAt,
        expires_at: params.expiresAt,
        attempts: 0,
      });

      return { user, challenge };
    });
  }

  activateUserAndConsumeAttempt(userId: string) {
    return this.prisma.db.transaction(async (tx) => {
      const consumed = await tx.orm.public.RegistrationChallenge.select('id')
        .where({ user_id: userId, consumed_at: null })
        .update({ consumed_at: new Date() });

      if (!consumed) {
        return null;
      }

      return tx.orm.public.User.select('id', 'email', 'status')
        .whereUnique({ id: userId })
        .update({ status: 'active' });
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
      'method',
      'secret_hash',
      'attempts',
      'last_sent_at',
      'expires_at',
      'consumed_at',
    )
      .where({ secret_hash: hash })
      .first();
  }

  incrementChallengeAttempt(
    id: string,
    expectedAttempts: number,
    shouldConsume = false,
  ) {
    return this.prisma.db.orm.public.RegistrationChallenge.select(
      'id',
      'attempts',
    )
      .where({ id, attempts: expectedAttempts, consumed_at: null })
      .update({
        attempts: expectedAttempts + 1,
        ...(shouldConsume ? { consumed_at: new Date() } : {}),
      });
  }

  findUserWithChallengeByEmail(email: string) {
    return this.prisma.db.orm.public.User.select('id', 'email', 'status')
      .whereUnique({ email })
      .include('registrationChallenge', (challenge) =>
        challenge.select(
          'id',
          'method',
          'last_sent_at',
          'expires_at',
          'consumed_at',
        ),
      )
      .first();
  }

  refreshRegistrationChallenge({
    id,
    method,
    secretHash,
    lastSentAt,
    expiresAt,
  }: RefreshRegistrationChallengeParams) {
    return this.prisma.db.orm.public.RegistrationChallenge.select(
      'id',
      'method',
      'last_sent_at',
      'expires_at',
    )
      .whereUnique({ id })
      .update({
        method: method,
        secret_hash: secretHash,
        last_sent_at: lastSentAt,
        expires_at: expiresAt,
        attempts: 0,
        consumed_at: null,
      });
  }
}
