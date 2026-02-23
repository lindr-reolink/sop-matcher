import { Inject, Injectable } from '@nestjs/common';

import { EditablePromptTemplateId, PromptTemplateAdminPort } from '../ports/prompt-template-admin.port';
import { TOKENS } from '../ports/tokens';

@Injectable()
export class UpdateEditablePromptUseCase {
  constructor(
    @Inject(TOKENS.PromptTemplateAdminPort)
    private readonly promptTemplateAdminPort: PromptTemplateAdminPort,
  ) {}

  async execute(input: {
    id: EditablePromptTemplateId;
    systemContent: string;
    userContent: string;
  }) {
    return this.promptTemplateAdminPort.updateEditablePromptModule(input);
  }
}

