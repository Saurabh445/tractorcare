import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PushService } from '../notifications/push.service.js';
import { CampaignsService } from './campaigns.service.js';
import { SuggestionsService } from './suggestions.service.js';

/**
 * The background work of messaging, in the API process: every 30 seconds it sends the campaigns whose time has come and
 * any push messages owed; every MAINTENANCE_SCAN_MINUTES (default 6 hours, and once two minutes after start) it runs the
 * maintenance scan. Each job is guarded so a slow run is never overlapped by the next. Off in tests (they call the
 * services directly) and when MESSAGING_SCHEDULER=off. Campaign runs lock their row, so two API processes are safe.
 */
@Injectable()
export class MessagingScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('MessagingScheduler');
  private timers: NodeJS.Timeout[] = [];
  private busy = { due: false, scan: false };

  constructor(
    private readonly config: ConfigService,
    private readonly campaigns: CampaignsService,
    private readonly suggestions: SuggestionsService,
    private readonly push: PushService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.get('NODE_ENV') === 'test' || this.config.get('MESSAGING_SCHEDULER') === 'off') return;
    const scanMinutes = Number(this.config.get('MAINTENANCE_SCAN_MINUTES') ?? 360);
    this.timers.push(setInterval(() => void this.tickDue(), 30_000));
    this.timers.push(setTimeout(() => void this.tickScan(), 120_000));
    this.timers.push(setInterval(() => void this.tickScan(), scanMinutes * 60_000));
    for (const t of this.timers) t.unref();
    this.log.log(`Scheduled messages every 30 s; maintenance scan every ${scanMinutes} min; push ${this.push.enabled ? 'on' : 'off (no FCM key)'}.`);
  }

  onApplicationShutdown(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  private async tickDue(): Promise<void> {
    if (this.busy.due) return;
    this.busy.due = true;
    try {
      const { ran } = await this.campaigns.runDue();
      if (ran) this.log.log(`Sent ${ran} scheduled message run(s).`);
      if (this.push.enabled) await this.push.flush();
    } catch (error) {
      this.log.error(`Scheduled sending failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    } finally {
      this.busy.due = false;
    }
  }

  private async tickScan(): Promise<void> {
    if (this.busy.scan) return;
    this.busy.scan = true;
    try {
      const r = await this.suggestions.scan();
      this.log.log(`Maintenance scan: ${r.tractors} tractors, ${r.created} new suggestion(s), ${r.outdated} outdated, ${r.archived} reminder(s) archived.`);
    } catch (error) {
      this.log.error(`Maintenance scan failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    } finally {
      this.busy.scan = false;
    }
  }
}
