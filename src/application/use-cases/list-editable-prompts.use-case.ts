import { Inject, Injectable } from '@nestjs/common';

import { PromptTemplateAdminPort } from '../ports/prompt-template-admin.port';
import { TOKENS } from '../ports/tokens';

@Injectable()
export class ListEditablePromptsUseCase {
  constructor(
    @Inject(TOKENS.PromptTemplateAdminPort)
    private readonly promptTemplateAdminPort: PromptTemplateAdminPort,
  ) {}

  async execute() {
    return this.promptTemplateAdminPort.listEditablePromptModules();
  }
}

