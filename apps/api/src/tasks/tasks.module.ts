import { Module } from '@nestjs/common';
import { ScorecardsModule } from '../scorecards/scorecards.module';
import { TasksController } from './tasks.controller';
import { MailActionsController } from './mail-actions.controller';
import { RequestRemindersController } from './request-reminders.controller';
import { RequestRemindersService } from './request-reminders.service';
import { RbacModule } from '../rbac/rbac.module';
import { CommentsController } from './comments.controller';
import { ApprovalStepsController } from './approval-steps.controller';
import { JwtModule } from '@nestjs/jwt';
import {
  AttachmentsController,
  FilesController,
  FileTokenService,
  TaskAttachmentsController,
  OvertimeProofController,
} from './attachments.controller';
import { TasksService } from './tasks.service';
import { CollaboratorsService } from './collaborators.service';
import { StorageService } from '../storage/storage.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { HolidayCalendarsModule } from '../holiday-calendars/holiday-calendars.module';
import { TimerSweeperService } from './timer-sweeper.service';
import { SLAModule } from '../sla/sla.module';

@Module({
  imports: [NotificationsModule, HolidayCalendarsModule, ScorecardsModule, SLAModule, RbacModule, JwtModule.register({})],
  controllers: [
    TasksController,
    MailActionsController,
    RequestRemindersController,
    CommentsController,
    ApprovalStepsController,
    TaskAttachmentsController,
    OvertimeProofController,
    AttachmentsController,
    FilesController,
  ],
  providers: [TasksService, RequestRemindersService, CollaboratorsService, StorageService, FileTokenService, TimerSweeperService],
  exports: [TimerSweeperService, TasksService, RequestRemindersService],
})
export class TasksModule {}
