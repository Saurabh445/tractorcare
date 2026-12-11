import { Injectable, Logger } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { redactSecrets } from '../../common/redact.js';
import { PrismaService } from '../../prisma/prisma.service.js';

/** Readiness probe for the database: a trivial query that must answer within a timeout. */
@Injectable()
export class PrismaHealthIndicator {
  private readonly logger = new Logger(PrismaHealthIndicator.name);

  constructor(
    private readonly indicator: HealthIndicatorService,
    private readonly prisma: PrismaService,
  ) {}

  async isHealthy(key = 'database', timeoutMs = 2000) {
    const session = this.indicator.check(key);
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs);
      });
      await Promise.race([this.prisma.$queryRaw`SELECT 1`, timeout]);
      return session.up();
    } catch (error) {
      // The real cause is logged; the response stays generic (error text could contain connection details).
      this.logger.error(
        redactSecrets(`Database readiness check failed: ${error instanceof Error ? error.message : String(error)}`),
      );
      return session.down({ message: 'database unreachable' });
    } finally {
      clearTimeout(timer);
    }
  }
}
