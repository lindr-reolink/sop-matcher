import { Injectable, Logger } from '@nestjs/common';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import {
  EditablePromptModule,
  EditablePromptTemplateId,
  PromptTemplateAdminPort,
} from '../../application/ports/prompt-template-admin.port';
import { MinimaxService } from '../../llm/minimax.service';

type PromptModuleDefinition = {
  id: EditablePromptTemplateId;
  title: string;
  systemTemplate: string;
  userTemplate: string;
};

const EDITABLE_PROMPT_MODULES: PromptModuleDefinition[] = [
  {
    id: 'infer_core_intent',
    title: '核心目标匹配 Prompt',
    systemTemplate: 'infer-core-intent.system.md',
    userTemplate: 'infer-core-intent.user.md',
  },
  {
    id: 'extract_scenario_facts',
    title: '场景事实抽取 Prompt',
    systemTemplate: 'extract-scenario-facts.system.md',
    userTemplate: 'extract-scenario-facts.user.md',
  },
];

@Injectable()
export class FilePromptTemplateAdminAdapter implements PromptTemplateAdminPort {
  private readonly logger = new Logger(FilePromptTemplateAdminAdapter.name);
  private readonly promptRoot = resolve(process.cwd(), 'docs', 'prompts', 'minimax');

  constructor(private readonly minimaxService: MinimaxService) {}

  async listEditablePromptModules(): Promise<EditablePromptModule[]> {
    return Promise.all(EDITABLE_PROMPT_MODULES.map((item) => this.readModule(item)));
  }

  async updateEditablePromptModule(input: {
    id: EditablePromptTemplateId;
    systemContent: string;
    userContent: string;
  }): Promise<EditablePromptModule | null> {
    const def = EDITABLE_PROMPT_MODULES.find((item) => item.id === input.id);
    if (!def) {
      return null;
    }

    const systemPath = this.resolvePromptPath(def.systemTemplate);
    const userPath = this.resolvePromptPath(def.userTemplate);
    await writeFile(systemPath, normalizePromptContent(input.systemContent), 'utf8');
    await writeFile(userPath, normalizePromptContent(input.userContent), 'utf8');
    this.minimaxService.invalidatePromptTemplateCache([def.systemTemplate, def.userTemplate]);
    this.logger.log(`[prompt:update] id=${def.id} system=${def.systemTemplate} user=${def.userTemplate}`);
    return this.readModule(def);
  }

  private async readModule(def: PromptModuleDefinition): Promise<EditablePromptModule> {
    const [systemContent, userContent] = await Promise.all([
      readFile(this.resolvePromptPath(def.systemTemplate), 'utf8'),
      readFile(this.resolvePromptPath(def.userTemplate), 'utf8'),
    ]);
    return {
      id: def.id,
      title: def.title,
      files: {
        system: {
          templateName: def.systemTemplate,
          content: systemContent,
        },
        user: {
          templateName: def.userTemplate,
          content: userContent,
        },
      },
    };
  }

  private resolvePromptPath(templateName: string): string {
    const resolved = resolve(this.promptRoot, templateName);
    if (!resolved.startsWith(`${this.promptRoot}/`) && resolved !== join(this.promptRoot, templateName)) {
      throw new Error(`Invalid prompt template path: ${templateName}`);
    }
    return resolved;
  }
}

function normalizePromptContent(content: string): string {
  const text = String(content ?? '');
  return text.endsWith('\n') ? text : `${text}\n`;
}

