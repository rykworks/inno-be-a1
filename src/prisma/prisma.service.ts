import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PostgresClient } from '@prisma/orm-postgres/runtime';
import type { Contract } from './contract.js';
import { db } from './db.js';

@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly db: PostgresClient<Contract> = db;

  async onModuleDestroy() {
    await this.db.close();
  }
}
