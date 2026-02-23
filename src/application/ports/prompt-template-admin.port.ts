export type EditablePromptTemplateId = 'infer_core_intent' | 'extract_scenario_facts';

export type EditablePromptFile = {
  templateName: string;
  content: string;
};

export type EditablePromptModule = {
  id: EditablePromptTemplateId;
  title: string;
  files: {
    system: EditablePromptFile;
    user: EditablePromptFile;
  };
};

export interface PromptTemplateAdminPort {
  listEditablePromptModules(): Promise<EditablePromptModule[]>;
  updateEditablePromptModule(input: {
    id: EditablePromptTemplateId;
    systemContent: string;
    userContent: string;
  }): Promise<EditablePromptModule | null>;
}

