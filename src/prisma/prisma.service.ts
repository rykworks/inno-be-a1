import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import postgres, { PostgresClient } from '@prisma/orm-postgres/runtime';
import type { Contract } from './contract.js';
import { contract } from './db.js';

@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly db: PostgresClient<Contract>;

  constructor(configService: ConfigService) {
    this.db = postgres({
      contract,
      url: configService.getOrThrow<string>('DATABASE_URL'),
    });
  }

  async onModuleDestroy() {
    await this.db.close();
  }
}
