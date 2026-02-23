import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

import { WorkflowMode } from '../../../application/workflow/workflow-mode';

export class ChatTurnDto {
  @IsString()
  @IsNotEmpty()
  sessionId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  message!: string;

  @IsOptional()
  @IsString()
  @IsIn(['classic', 'tool_agent', 'knowledge_graph'])
  workflowMode?: WorkflowMode;
}

export class ResetSessionDto {
  @IsString()
  @IsNotEmpty()
  sessionId!: string;
}

export class V2TurnBodyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  message!: string;

  @IsOptional()
  @IsString()
  @IsIn(['classic', 'tool_agent', 'knowledge_graph'])
  workflowMode?: WorkflowMode;
}
