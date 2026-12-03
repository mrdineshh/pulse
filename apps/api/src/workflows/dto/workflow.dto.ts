import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength } from 'class-validator';
import { WorkflowStatusCategory } from '@prisma/client';

export class CreateWorkflowDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsUUID()
  department_id?: string | null;

  @IsOptional()
  @IsBoolean()
  is_default?: boolean;
}

export class UpdateWorkflowDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsUUID()
  department_id?: string | null;

  @IsOptional()
  @IsBoolean()
  is_default?: boolean;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class CreateWorkflowStatusDto {
  @IsString()
  @Matches(/^[a-z0-9_]+$/)
  key!: string;

  @IsString()
  label!: string;

  @IsEnum(WorkflowStatusCategory)
  category!: WorkflowStatusCategory;

  @IsInt()
  @Min(0)
  display_order!: number;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsBoolean()
  requires_hold_reason?: boolean;

  @IsOptional()
  @IsBoolean()
  requires_estimate_before_entry?: boolean;

  @IsOptional()
  @IsBoolean()
  is_review_status?: boolean;
}

export class UpdateWorkflowStatusDto {
  @IsOptional()
  @IsString()
  label?: string;

  @IsOptional()
  @IsEnum(WorkflowStatusCategory)
  category?: WorkflowStatusCategory;

  @IsOptional()
  @IsInt()
  @Min(0)
  display_order?: number;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsBoolean()
  requires_hold_reason?: boolean;

  @IsOptional()
  @IsBoolean()
  requires_estimate_before_entry?: boolean;

  @IsOptional()
  @IsBoolean()
  is_review_status?: boolean;
}

export class UpdateWorkflowTransitionDto {
  @IsOptional()
  @IsString()
  required_permission?: string | null;

  @IsOptional()
  @IsBoolean()
  requires_approval?: boolean;
}

export class CreateWorkflowTransitionDto {
  @IsUUID()
  from_status_id!: string;

  @IsUUID()
  to_status_id!: string;

  @IsOptional()
  @IsString()
  required_permission?: string | null;

  @IsOptional()
  @IsBoolean()
  requires_approval?: boolean;
}
