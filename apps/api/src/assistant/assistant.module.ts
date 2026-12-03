import { Module } from '@nestjs/common';
import { AssistantController } from './assistant.controller';
import { AssistantService } from './assistant.service';
import { TasksModule } from '../tasks/tasks.module';
import { TimesheetModule } from '../timesheet/timesheet.module';
import { ScorecardsModule } from '../scorecards/scorecards.module';
import { CallsModule } from '../calls/calls.module';
import { MonitoringModule } from '../monitoring/monitoring.module';

@Module({
  imports: [TasksModule, TimesheetModule, ScorecardsModule, CallsModule, MonitoringModule],
  controllers: [AssistantController],
  // VertexClient, the aliases and the missed-question log come from the global SystemHealthModule
  providers: [AssistantService],
})
export class AssistantModule {}
