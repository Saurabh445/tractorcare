import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

/**
 * Delivers a one-time code to a phone. A real vendor is a future decision (see docs/PLACEHOLDERS.md), so the rest
 * of the code depends only on this seam.
 */
export abstract class SmsProvider {
  abstract sendOtp(phone: string, code: string): Promise<void>;
}

/** AUTH_MODE=dev: nothing is sent; the code is the fixed DEV_OTP_CODE. The server refuses to run this in production. */
@Injectable()
export class DevSmsProvider extends SmsProvider {
  private readonly logger = new Logger('DevSms');

  override async sendOtp(): Promise<void> {
    // Deliberately logs neither the phone number nor the code.
    this.logger.debug('Development mode: no SMS sent. Use the fixed development code.');
  }
}

/** AUTH_MODE=sms before a vendor is integrated: fail clearly instead of pretending a code was sent. */
@Injectable()
export class UnconfiguredSmsProvider extends SmsProvider {
  override async sendOtp(): Promise<void> {
    throw new ServiceUnavailableException({
      code: 'SMS_PROVIDER_NOT_CONFIGURED',
      message: 'No SMS provider is configured, so one-time codes cannot be sent.',
    });
  }
}
