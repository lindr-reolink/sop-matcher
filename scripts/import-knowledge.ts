import { readFileSync } from 'fs';
import { createInterface } from 'readline';
import { Client } from 'pg';
import { extractDeviceType } from '../src/domain/knowledge/device-type.extractor';

type ScenarioConfig = {
  scenario_name: string;
  selected_value: string;
  available_options: string[];
  scenario_number: number;
};

type SopConfig = {
  sop_id: string;
  sop_title: string;
  remark: string;
  scenarios: ScenarioConfig[];
};

type KnowledgeFile = {
  mapping_info: { total_goals: number; total_mappings: number };
  goal_to_sops: Record<string, SopConfig[]>;
};

async function confirm(message: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(message, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase() === 'y');
    });
  });
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

async function main() {
  const filePath = process.argv[2] || './goal_to_sop_mapping_with_scenarios.json';
  console.log(`Reading knowledge file: ${filePath}`);

  const raw = readFileSync(filePath, 'utf-8');
  const data = JSON.parse(raw) as KnowledgeFile;

  const ok = await confirm('⚠️  This will DELETE all existing data. Continue? (y/N) ');
  if (!ok) {
    console.log('Aborted.');
    process.exit(0);
  }

  const client = new Client({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME || 'sop_matcher',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || '',
  });

  await client.connect();
  console.log('Connected to PostgreSQL.');

  try {
    await client.query('BEGIN');

    // Clear all tables (respecting FK order)
    await client.query('DELETE FROM import_history');
    await client.query('DELETE FROM routing_rules');
    await client.query('DELETE FROM goal_sop_mappings');
    await client.query('DELETE FROM scenario_options');
    await client.query('DELETE FROM scenario_dimensions');
    await client.query('DELETE FROM sops');
    await client.query('DELETE FROM goals');
    console.log('Cleared all tables.');

    // Collect unique goals, SOPs, dimensions, options
    const goalMap = new Map<string, string>(); // goalText -> goalId
    const sopMap = new Map<string, string>(); // sop_id -> sopUuid
    const dimensionMap = new Map<string, string>(); // dimensionName -> dimensionUuid
    const optionMap = new Map<string, string>(); // `${dimensionName}::${optionValue}` -> optionUuid

    const stats = { goals: 0, sops: 0, dimensions: 0, options: 0, mappings: 0, rules: 0 };

    // Pass 1: Insert goals
    for (const goalText of Object.keys(data.goal_to_sops)) {
      const res = await client.query(
        'INSERT INTO goals (goal_text, normalized_text) VALUES ($1, $2) RETURNING id',
        [goalText, normalizeText(goalText)],
      );
      goalMap.set(goalText, res.rows[0].id);
      stats.goals++;
    }
    console.log(`Inserted ${stats.goals} goals.`);

    // Pass 2: Insert unique SOPs
    for (const sops of Object.values(data.goal_to_sops)) {
      for (const sop of sops) {
        if (sopMap.has(sop.sop_id)) continue;
        const deviceType = extractDeviceType(sop.sop_title);
        const res = await client.query(
          'INSERT INTO sops (sop_id, sop_title, device_type, remark) VALUES ($1, $2, $3, $4) RETURNING id',
          [sop.sop_id, sop.sop_title, deviceType, sop.remark || ''],
        );
        sopMap.set(sop.sop_id, res.rows[0].id);
        stats.sops++;
      }
    }
    console.log(`Inserted ${stats.sops} SOPs.`);

    // Pass 3: Collect and insert unique dimensions + options
    for (const sops of Object.values(data.goal_to_sops)) {
      for (const sop of sops) {
        for (const scenario of sop.scenarios ?? []) {
          const dimName = scenario.scenario_name;
          if (!dimensionMap.has(dimName)) {
            const res = await client.query(
              'INSERT INTO scenario_dimensions (dimension_name) VALUES ($1) RETURNING id',
              [dimName],
            );
            dimensionMap.set(dimName, res.rows[0].id);
            stats.dimensions++;
          }
          const dimId = dimensionMap.get(dimName)!;

          // Collect all unique options for this dimension
          const allValues = new Set([scenario.selected_value, ...(scenario.available_options ?? [])]);
          for (const optVal of allValues) {
            const key = `${dimName}::${optVal}`;
            if (optionMap.has(key)) continue;
            const res = await client.query(
              'INSERT INTO scenario_options (dimension_id, option_value, normalized_value) VALUES ($1, $2, $3) RETURNING id',
              [dimId, optVal, normalizeText(optVal)],
            );
            optionMap.set(key, res.rows[0].id);
            stats.options++;
          }
        }
      }
    }
    console.log(`Inserted ${stats.dimensions} dimensions, ${stats.options} options.`);

    // Pass 4: Insert goal_sop_mappings and routing_rules
    for (const [goalText, sops] of Object.entries(data.goal_to_sops)) {
      const goalId = goalMap.get(goalText)!;
      for (const sop of sops) {
        const sopUuid = sopMap.get(sop.sop_id)!;

        await client.query(
          'INSERT INTO goal_sop_mappings (goal_id, sop_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [goalId, sopUuid],
        );
        stats.mappings++;

        for (const scenario of sop.scenarios ?? []) {
          const dimId = dimensionMap.get(scenario.scenario_name)!;
          const optKey = `${scenario.scenario_name}::${scenario.selected_value}`;
          const optId = optionMap.get(optKey)!;

          await client.query(
            `INSERT INTO routing_rules (goal_id, sop_id, dimension_id, required_option_id, scenario_number)
             VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
            [goalId, sopUuid, dimId, optId, scenario.scenario_number],
          );
          stats.rules++;
        }
      }
    }
    console.log(`Inserted ${stats.mappings} mappings, ${stats.rules} routing rules.`);

    // Record import history
    await client.query(
      'INSERT INTO import_history (source_file, stats) VALUES ($1, $2)',
      [filePath, JSON.stringify(stats)],
    );

    await client.query('COMMIT');
    console.log('\nImport completed successfully!');
    console.log('Stats:', JSON.stringify(stats, null, 2));
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Import failed, rolled back:', error);
    process.exit(1);
  } finally {
    await client.end();
  }
}

main();
