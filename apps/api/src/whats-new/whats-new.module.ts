import { Module } from '@nestjs/common';
import { MonitoringModule } from '../monitoring/monitoring.module';
import { WhatsNewController } from './whats-new.controller';

@Module({ imports: [MonitoringModule], controllers: [WhatsNewController] })
export class WhatsNewModule {}
