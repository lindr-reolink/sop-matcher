import { Inject, Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync } from 'fs';
import { Pool } from 'pg';

import { GraphKnowledgeRepository } from '../../application/ports/graph-knowledge.repository.port';
import { extractDeviceType } from '../../domain/knowledge/device-type.extractor';
import { KnowledgeFile } from '../../domain/knowledge/knowledge.models';
import { KnowledgeGraphIndex } from '../../domain/knowledge/knowledge-graph-index';
import { Goal, GoalSopMapping, RoutingRule, ScenarioDimension, ScenarioOption, Sop } from '../../domain/knowledge/graph.models';

@Injectable()
export class PostgresKnowledgeRepository implements GraphKnowledgeRepository, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PostgresKnowledgeRepository.name);
  private pool: Pool | null = null;
  private index: KnowledgeGraphIndex | null = null;
  private fallbackFromFile = false;

  constructor(@Inject(ConfigService) private readonly configService: ConfigService) {}

  async onModuleInit() {
    const host = this.configService.get<string>('DB_HOST');
    if (!host) {
      this.logger.warn('DB_HOST not configured, falling back to local knowledge file for knowledge_graph workflow.');
      this.loadFromKnowledgeFileFallback();
      return;
    }

    this.pool = new Pool({
      host,
      port: this.configService.get<number>('DB_PORT') ?? 5432,
      database: this.configService.get<string>('DB_NAME') ?? 'sop_matcher',
      user: this.configService.get<string>('DB_USER') ?? 'postgres',
      password: this.configService.get<string>('DB_PASSWORD') ?? '',
    });

    try {
      await this.pool.query('SELECT 1');
      this.logger.log('Connected to PostgreSQL.');
      await this.loadAndBuildIndex();
      this.fallbackFromFile = false;
    } catch (error) {
      this.logger.error(`Failed to connect to PostgreSQL: ${(error as Error).message}`);
      this.pool = null;
      this.loadFromKnowledgeFileFallback();
    }
  }

  async onModuleDestroy() {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }

  getIndex(): KnowledgeGraphIndex {
    if (!this.index) {
      throw new Error('KnowledgeGraphIndex not initialized. Is PostgreSQL configured and connected?');
    }
    return this.index;
  }

  async loadAndBuildIndex(): Promise<KnowledgeGraphIndex> {
    if (!this.pool) {
      throw new Error('PostgreSQL pool not connected');
    }

    const startedAt = Date.now();

    const [goalsRes, sopsRes, dimsRes, optsRes, rulesRes, mappingsRes] = await Promise.all([
      this.pool.query('SELECT id, goal_text, normalized_text FROM goals'),
      this.pool.query('SELECT id, sop_id, sop_title, device_type, remark FROM sops'),
      this.pool.query('SELECT id, dimension_name FROM scenario_dimensions'),
      this.pool.query('SELECT id, dimension_id, option_value, normalized_value FROM scenario_options'),
      this.pool.query('SELECT id, goal_id, sop_id, dimension_id, required_option_id, scenario_number FROM routing_rules'),
      this.pool.query('SELECT goal_id, sop_id FROM goal_sop_mappings'),
    ]);

    const goals: Goal[] = goalsRes.rows.map((r) => ({
      id: r.id,
      goalText: r.goal_text,
      normalizedText: r.normalized_text,
    }));

    const sops: Sop[] = sopsRes.rows.map((r) => ({
      id: r.id,
      sopId: r.sop_id,
      sopTitle: r.sop_title,
      deviceType: r.device_type,
      remark: r.remark ?? '',
    }));

    const optionsByDimension = new Map<string, ScenarioOption[]>();
    const allOptions: ScenarioOption[] = [];
    for (const r of optsRes.rows) {
      const opt: ScenarioOption = {
        id: r.id,
        dimensionId: r.dimension_id,
        optionValue: r.option_value,
        normalizedValue: r.normalized_value,
      };
      allOptions.push(opt);
      const list = optionsByDimension.get(r.dimension_id) ?? [];
      list.push(opt);
      optionsByDimension.set(r.dimension_id, list);
    }

    const dimensions: ScenarioDimension[] = dimsRes.rows.map((r) => ({
      id: r.id,
      dimensionName: r.dimension_name,
      options: optionsByDimension.get(r.id) ?? [],
    }));

    const rules: RoutingRule[] = rulesRes.rows.map((r) => ({
      id: r.id,
      goalId: r.goal_id,
      sopId: r.sop_id,
      dimensionId: r.dimension_id,
      requiredOptionId: r.required_option_id,
      scenarioNumber: r.scenario_number,
    }));

    const mappings: GoalSopMapping[] = mappingsRes.rows.map((r) => ({
      goalId: r.goal_id,
      sopId: r.sop_id,
    }));

    this.index = new KnowledgeGraphIndex(goals, sops, dimensions, allOptions, rules, mappings);

    this.logger.log(
      `KnowledgeGraphIndex built in ${Date.now() - startedAt}ms: ${goals.length} goals, ${sops.length} SOPs, ${dimensions.length} dims, ${rules.length} rules`,
    );

    return this.index;
  }

  async reloadIndex(): Promise<void> {
    await this.loadAndBuildIndex();
  }

  async healthCheck(): Promise<{ connected: boolean; goalCount: number; sopCount: number }> {
    if (!this.index) {
      return { connected: false, goalCount: 0, sopCount: 0 };
    }
    if (this.fallbackFromFile || !this.pool) {
      return {
        connected: false,
        goalCount: this.index.allGoalTexts.length,
        sopCount: this.index.sopsById.size,
      };
    }
    try {
      await this.pool.query('SELECT 1');
      return {
        connected: true,
        goalCount: this.index.allGoalTexts.length,
        sopCount: this.index.sopsById.size,
      };
    } catch {
      return { connected: false, goalCount: 0, sopCount: 0 };
    }
  }

  private loadFromKnowledgeFileFallback(): void {
    const knowledgePath =
      this.configService.get<string>('KNOWLEDGE_FILE_PATH') ?? './goal_to_sop_mapping_with_scenarios.json';

    try {
      this.index = buildKnowledgeGraphIndexFromFile(knowledgePath);
      this.fallbackFromFile = true;
      this.logger.log(
        `KnowledgeGraphIndex loaded from file fallback: ${knowledgePath}, goals=${this.index.allGoalTexts.length}, sops=${this.index.sopsById.size}`,
      );
    } catch (error) {
      this.index = null;
      this.fallbackFromFile = false;
      this.logger.error(
        `Failed to load file fallback knowledge index from ${knowledgePath}: ${(error as Error).message}`,
      );
    }
  }
}

function buildKnowledgeGraphIndexFromFile(path: string): KnowledgeGraphIndex {
  const raw = readFileSync(path, 'utf-8');
  const data = JSON.parse(raw) as KnowledgeFile;

  const goals: Goal[] = [];
  const sops: Sop[] = [];
  const dimensions: ScenarioDimension[] = [];
  const options: ScenarioOption[] = [];
  const rules: RoutingRule[] = [];
  const mappings: GoalSopMapping[] = [];

  const goalIdByText = new Map<string, string>();
  const sopIdByExternalId = new Map<string, string>();
  const dimensionByName = new Map<string, ScenarioDimension>();
  const optionIdByDimensionAndValue = new Map<string, string>();
  const mappingDedup = new Set<string>();
  const ruleDedup = new Set<string>();

  let goalSeq = 0;
  let dimensionSeq = 0;
  let optionSeq = 0;
  let ruleSeq = 0;

  for (const [goalText, sopConfigs] of Object.entries(data.goal_to_sops)) {
    goalSeq += 1;
    const goalId = `goal_${goalSeq}`;
    goalIdByText.set(goalText, goalId);
    goals.push({
      id: goalId,
      goalText,
      normalizedText: normalizeText(goalText),
    });

    for (const sopConfig of sopConfigs) {
      const sopDbId = sopIdByExternalId.get(sopConfig.sop_id) ?? `sop_${sopConfig.sop_id}`;
      if (!sopIdByExternalId.has(sopConfig.sop_id)) {
        sopIdByExternalId.set(sopConfig.sop_id, sopDbId);
        sops.push({
          id: sopDbId,
          sopId: sopConfig.sop_id,
          sopTitle: sopConfig.sop_title,
          deviceType: extractDeviceType(sopConfig.sop_title),
          remark: sopConfig.remark ?? '',
        });
      }

      const mappingKey = `${goalId}::${sopDbId}`;
      if (!mappingDedup.has(mappingKey)) {
        mappingDedup.add(mappingKey);
        mappings.push({ goalId, sopId: sopDbId });
      }

      for (const scenario of sopConfig.scenarios ?? []) {
        let dimension = dimensionByName.get(scenario.scenario_name);
        if (!dimension) {
          dimensionSeq += 1;
          dimension = {
            id: `dim_${dimensionSeq}`,
            dimensionName: scenario.scenario_name,
            options: [],
          };
          dimensionByName.set(scenario.scenario_name, dimension);
          dimensions.push(dimension);
        }

        const optionValues = new Set<string>([scenario.selected_value, ...(scenario.available_options ?? [])]);
        for (const optionValue of optionValues) {
          const key = `${dimension.id}::${optionValue}`;
          if (optionIdByDimensionAndValue.has(key)) continue;
          optionSeq += 1;
          const option: ScenarioOption = {
            id: `opt_${optionSeq}`,
            dimensionId: dimension.id,
            optionValue,
            normalizedValue: normalizeText(optionValue),
          };
          optionIdByDimensionAndValue.set(key, option.id);
          dimension.options.push(option);
          options.push(option);
        }

        const selectedOptionId = optionIdByDimensionAndValue.get(`${dimension.id}::${scenario.selected_value}`);
        if (!selectedOptionId) continue;

        const scenarioNumber =
          Number.isFinite(scenario.scenario_number) && scenario.scenario_number > 0
            ? scenario.scenario_number
            : dimension.options.length;
        const dedupKey = `${goalId}::${sopDbId}::${dimension.id}::${selectedOptionId}::${scenarioNumber}`;
        if (ruleDedup.has(dedupKey)) continue;

        ruleSeq += 1;
        ruleDedup.add(dedupKey);
        rules.push({
          id: `rule_${ruleSeq}`,
          goalId,
          sopId: sopDbId,
          dimensionId: dimension.id,
          requiredOptionId: selectedOptionId,
          scenarioNumber,
        });
      }
    }
  }

  return new KnowledgeGraphIndex(goals, sops, dimensions, options, rules, mappings);
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
