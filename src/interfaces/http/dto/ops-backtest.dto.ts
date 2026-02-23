import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import { WorkflowMode } from '../../../application/workflow/workflow-mode';

export class BacktestInputRowDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  conversation?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  messages?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  expectedGoal?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  expectedSopTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  expectedSopId?: string;
}

export class CreateBacktestRunDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  datasetName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  datasetVersion?: string;

  @IsOptional()
  @IsString()
  @IsIn(['classic', 'tool_agent', 'knowledge_graph'])
  workflowMode?: WorkflowMode;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => BacktestInputRowDto)
  rows!: BacktestInputRowDto[];
}
