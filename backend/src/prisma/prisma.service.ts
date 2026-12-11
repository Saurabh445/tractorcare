import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../generated/prisma/client.js';
import type { EnvironmentVariables } from '../config/env.validation.js';

/**
 * The single database client for the application (Prisma 7 + the `pg` driver adapter).
 * Business code never builds its own client; it injects this service.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    super({ adapter: new PrismaPg({ connectionString: config.getOrThrow('DATABASE_URL') }) });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Database client ready');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

/** Either the plain client or the client handed to a `$transaction` callback: both expose the same models. */
export type DbClient = Prisma.TransactionClient | PrismaService;
