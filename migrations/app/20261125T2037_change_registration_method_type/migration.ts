#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/8cdbf86fc45c057431f5c1e64935ee7445a151bfd8d1c886672b2d675972e8d1/contract';
import endContract from '../../snapshots/8cdbf86fc45c057431f5c1e64935ee7445a151bfd8d1c886672b2d675972e8d1/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/9e77fb88cd2eecdb15283239cfbd910347b3dc9376c9c05c2e658497c4764b5e/contract';
import startContract from '../../snapshots/9e77fb88cd2eecdb15283239cfbd910347b3dc9376c9c05c2e658497c4764b5e/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      ...this.renameColumn({
        schema: 'public',
        table: 'registration_challenges',
        column: 'type',
        to: 'method',
      }),
      this.dropCheckConstraint({
        schema: 'public',
        table: 'registration_challenges',
        constraint: 'registration_challenges_type_check_0ad1a5df',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'registration_challenges',
        constraint: 'registration_challenges_method_check_d7da50f0',
        expression: sql`"method" IN ('otp', 'magic_link')`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
