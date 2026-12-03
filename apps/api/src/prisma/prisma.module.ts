import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { JobLockService } from '../common/job-lock.service';
import { AccessService } from '../common/access.service';
import { AccessLogService } from '../rbac/access-log.service';
import { ManagerSyncService } from '../common/manager-sync.service';

@Global()
@Module({
  providers: [PrismaService, JobLockService, ManagerSyncService, AccessService, AccessLogService],
  exports: [PrismaService, JobLockService, ManagerSyncService, AccessService, AccessLogService],
})
export class PrismaModule {}
