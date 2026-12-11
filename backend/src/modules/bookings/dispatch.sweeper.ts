import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NodeEnv, type EnvironmentVariables } from '../../config/env.validation.js';
import { DispatchService } from './dispatch.service.js';

const SWEEP_EVERY_MS = 15_000;

/**
 * Runs the offer sweep on a timer so an unanswered offer passes to the next mechanic without anyone clicking.
 * One process is assumed (single backend instance); if the API is ever scaled out the sweep stays safe because it
 * runs under per-booking row locks, only redundant. Skipped under tests, which call `sweep()` directly.
 */
@Injectable()
export class DispatchSweeper implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(DispatchSweeper.name);
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly dispatch: DispatchService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.getOrThrow<NodeEnv>('NODE_ENV') === NodeEnv.Test) return;
    this.timer = setInterval(() => void this.tick(), SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.dispatch.sweep();
      if (result.expiredOffers > 0) this.logger.log(`Expired ${result.expiredOffers} offer(s) on ${result.bookings} booking(s)`);
    } catch (error) {
      this.logger.error(`Offer sweep failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
