import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

test('decision policy finalizes on strong top candidate', async () => {
  const { decideNextAction } = require('../dist/domain/matching/services/decision-policy.js');

  const result = decideNextAction({
    sopCandidates: [
      {
        goal: 'A',
        sopId: 'S1',
        sopTitle: 'Top SOP',
        remark: '',
        score: 0.9,
        scenarioMatchScore: 0.8,
        matchedScenarioCount: 2,
        conflictScenarioCount: 0,
        missingScenarios: [],
        matchedScenarios: [],
        conflictScenarios: [],
        requiredScenarios: [],
      },
      {
        goal: 'B',
        sopId: 'S2',
        sopTitle: 'Second SOP',
        remark: '',
        score: 0.2,
        scenarioMatchScore: 0.2,
        matchedScenarioCount: 0,
        conflictScenarioCount: 0,
        missingScenarios: [],
        matchedScenarios: [],
        conflictScenarios: [],
        requiredScenarios: [],
      },
    ],
    answeredScenarios: {},
    inferredIntent: 'network issue',
    userMessage: 'network issue',
    clarification: null,
  });

  assert.equal(result.nextAction, 'finalize');
  assert.equal(result.recommendation?.sopId, 'S1');
});

test('decision policy clarifies when unresolved but possible', async () => {
  const { decideNextAction } = require('../dist/domain/matching/services/decision-policy.js');

  const result = decideNextAction({
    sopCandidates: [
      {
        goal: 'A',
        sopId: 'S1',
        sopTitle: 'Top SOP',
        remark: '',
        score: 0.4,
        scenarioMatchScore: 0.3,
        matchedScenarioCount: 1,
        conflictScenarioCount: 0,
        missingScenarios: [{ scenario_name: 'Power', selected_value: 'Battery', available_options: ['Battery'], scenario_number: 1 }],
        matchedScenarios: [],
        conflictScenarios: [],
        requiredScenarios: [],
      },
    ],
    answeredScenarios: {},
    inferredIntent: 'power issue',
    userMessage: 'power issue',
    clarification: {
      name: 'Power',
      options: ['Battery', 'DC'],
      score: 1,
      sampleOrder: 1,
    },
  });

  assert.equal(result.nextAction, 'clarify');
  assert.equal(result.clarification?.name, 'Power');
});

test('decision policy finalizes directly when matched SOP has no scenarios', async () => {
  const { decideNextAction } = require('../dist/domain/matching/services/decision-policy.js');

  const result = decideNextAction({
    sopCandidates: [
      {
        goal: 'A',
        sopId: 'S_NO_SCENARIO',
        sopTitle: 'No Scenario SOP',
        remark: '',
        score: 0.22,
        scenarioMatchScore: 0.2,
        matchedScenarioCount: 0,
        conflictScenarioCount: 0,
        missingScenarios: [],
        matchedScenarios: [],
        conflictScenarios: [],
        requiredScenarios: [],
      },
      {
        goal: 'B',
        sopId: 'S_OTHER',
        sopTitle: 'Other SOP',
        remark: '',
        score: 0.2,
        scenarioMatchScore: 0.2,
        matchedScenarioCount: 0,
        conflictScenarioCount: 0,
        missingScenarios: [],
        matchedScenarios: [],
        conflictScenarios: [],
        requiredScenarios: [],
      },
    ],
    answeredScenarios: {},
    inferredIntent: 'test intent',
    userMessage: 'test',
    clarification: {
      name: 'Power',
      options: ['Battery', 'DC'],
      score: 1,
      infoGainScore: 0.9,
      candidateCoverage: 1,
      optionCount: 2,
      sampleOrder: 1,
    },
  });

  assert.equal(result.nextAction, 'finalize');
  assert.equal(result.recommendation?.sopId, 'S_NO_SCENARIO');
});
