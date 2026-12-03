import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

import { CALL_MAX_MINUTES } from '@taskapp/shared-types';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export class CreateCallDto {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  customer_name!: string;

  /** The day the call happened, YYYY-MM-DD. */
  @Matches(DATE_RE, { message: 'call_date must be YYYY-MM-DD' })
  call_date!: string;

  @IsInt()
  @Min(1)
  @Max(CALL_MAX_MINUTES, { message: 'One call can be at most 8 hours.' })
  duration_minutes!: number;

  @IsString()
  @MinLength(3)
  @MaxLength(10_000)
  description!: string;

  @IsOptional()
  @IsUUID()
  department_id?: string;

  /** Admin only: log the call on behalf of someone else. */
  @IsOptional()
  @IsUUID()
  owner_id?: string;
}

export class UpdateCallDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  customer_name?: string;

  @IsOptional()
  @Matches(DATE_RE, { message: 'call_date must be YYYY-MM-DD' })
  call_date?: string;

  @IsOptional()
  @IsInt()
  @Min(1, { message: 'A call needs at least one minute.' })
  @Max(CALL_MAX_MINUTES, { message: 'One call can be at most 8 hours.' })
  duration_minutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  description?: string;
}

export class CallChangeRequestDto extends UpdateCallDto {
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}

export class DecideCallChangeDto {
  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ConvertTasksToCallsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  task_ids!: string[];
}

export class CallOvertimeDto {
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  note!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  proof?: string;
}

export class DecideCallOvertimeDto {
  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
