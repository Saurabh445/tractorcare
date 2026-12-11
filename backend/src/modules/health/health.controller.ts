import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';
import { Public } from '../auth/auth.decorators.js';
import { PrismaHealthIndicator } from './prisma.health-indicator.js';

/**
 * Health endpoints live OUTSIDE the /api/v1 prefix (see app.setup.ts) because load balancers and
 * orchestrators probe fixed, unversioned paths. They are public and expose no business data.
 */
@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly database: PrismaHealthIndicator,
  ) {}

  /** Liveness: is the process up and serving HTTP? Touches no dependency, so it never flaps with the database. */
  @Get()
  @ApiOperation({ summary: 'Liveness probe: the process is running' })
  @ApiOkResponse({ description: 'Process is alive' })
  live() {
    return {
      status: 'ok' as const,
      service: 'tractor-platform-backend',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  /** Readiness: can this instance serve real traffic? Fails (503) when the database is unreachable. */
  @Get('ready')
  @HealthCheck()
  @ApiOperation({ summary: 'Readiness probe: dependencies (database) are reachable' })
  @ApiOkResponse({ description: 'All dependencies are up' })
  @ApiServiceUnavailableResponse({ description: 'A dependency is down' })
  ready() {
    return this.health.check([() => this.database.isHealthy('database')]);
  }
}
