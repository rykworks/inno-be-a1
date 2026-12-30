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
  previousLastSentAt: Date;
  resendAllowedBefore: Date;
  method: ChallengeType;
  secretHash: string;
  lastSentAt: Date;
  expiresAt: Date;
}

@Injectable()
export class AuthRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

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

  activateUserAndConsumeAttempt(
    challengeId: string,
    expectedSecretHash: string,
  ) {
    return this.prisma.db.transaction(async (tx) => {
      const consumed = await tx.orm.public.RegistrationChallenge.select(
        'id',
        'user_id',
      )
        .where({
          id: challengeId,
          secret_hash: expectedSecretHash,
          consumed_at: null,
        })
        .update({ consumed_at: new Date() });

      if (!consumed) {
        return null;
      }

      return tx.orm.public.User.select('id', 'email', 'status')
        .whereUnique({ id: consumed.user_id })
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

  async incrementChallengeAttempt(
    id: string,
    maxAttempts: number,
  ): Promise<{
    id: string;
    attempts: number;
    consumed_at: Date | null;
  } | null> {
    const updated =
      await this.prisma.db.orm.public.RegistrationChallenge.select(
        'id',
        'attempts',
        'consumed_at',
      )
        .where({ id, consumed_at: null })
        .where((challenge) => challenge.attempts.lt(maxAttempts))
        .updateAll((challenge, { fns }) => ({
          attempts: fns.raw`${challenge.attempts} + 1`.returns('pg/int4@1'),
          consumed_at:
            fns.raw`CASE WHEN ${challenge.attempts} + 1 >= ${maxAttempts} THEN now() ELSE NULL END`.returns(
              'pg/timestamptz-date@1',
            ),
        }));

    return updated[0] ?? null;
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

  async refreshRegistrationChallenge({
    id,
    previousLastSentAt,
    resendAllowedBefore,
    method,
    secretHash,
    lastSentAt,
    expiresAt,
  }: RefreshRegistrationChallengeParams) {
    const updated =
      await this.prisma.db.orm.public.RegistrationChallenge.select(
        'id',
        'method',
        'last_sent_at',
        'expires_at',
      )
        .where({ id, last_sent_at: previousLastSentAt })
        .where((challenge) => challenge.last_sent_at.lte(resendAllowedBefore))
        .where((challenge) => challenge.user.some({ status: 'pending' }))
        .updateAll({
          method,
          secret_hash: secretHash,
          last_sent_at: lastSentAt,
          expires_at: expiresAt,
          attempts: 0,
          consumed_at: null,
        });

    return updated[0] ?? null;
  }
}
