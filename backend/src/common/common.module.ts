import { Global, Module } from '@nestjs/common';
import { SequenceService } from './sequence.service.js';

/** Small services every business module needs. */
@Global()
@Module({ providers: [SequenceService], exports: [SequenceService] })
export class CommonModule {}
