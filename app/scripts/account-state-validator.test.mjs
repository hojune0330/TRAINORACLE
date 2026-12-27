import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { buildAccountStateValidator } from './build-account-state-validator.mjs'
import { joinAccountGoalProgramCollection, validateAccountStateDocument, validateAccountStateDocumentUpdate } from '../../supabase/functions/_shared/account-state-validator.mjs'

test('server state validator rejects missing and invented state envelopes', () => {
  for (const value of [null, undefined, {}, { version: 3, state: 'ACCOUNT_STATE', kind: 'JOURNAL', data: {} },
    { version: 3, state: 'ACCOUNT_STATE', kind: 'PLAN', data: {} },
    { version: 3, state: 'ACCOUNT_STATE', kind: 'DECORATIONS', data: {} }]) {
    assert.equal(validateAccountStateDocument(value), false)
  }
  assert.equal(validateAccountStateDocumentUpdate(null, {}), false)
})

test('server bundle stays independent from browser authentication and storage clients', async () => {
  const result = await buildAccountStateValidator()
  const inputs = Object.values(result.metafile.outputs).flatMap(output =>
    Object.entries(output.inputs).filter(([, info]) => info.bytesInOutput > 0).map(([name]) => name))
  assert.ok(inputs.length > 0)
  assert.deepEqual(inputs.filter(name => /supabase-js|account-plan-service|account-decoration-service|local-journal-ownership|account-journal-api/.test(name)), [])
})

test('the deployed validator contract reopens a race plan built by the app and rejects altered parts', async () => {
  const app = fileURLToPath(new URL('../', import.meta.url))
  // Generate on the client side, then cross the JSON boundary into the actual Edge bundle.
  const result = await build({
    absWorkingDir: app, tsconfig: 'tsconfig.json', bundle: true, write: false, platform: 'node', format: 'esm',
    stdin: { resolveDir: app, contents: `
      export { syntheticGoalProgram } from './src/domain/account/account-goal-program.test-fixtures'
      export { splitAccountGoalProgramCollection } from './src/domain/account/account-goal-program-schema'
      export { generateGoalTrainingProgram } from './src/domain/goal-training-program'
      import { evaluateD9ColloquialLayer } from '@impl/d9/evaluator'
      import { mapD9ResultToRveSignal } from '@impl/rve/signal'
      import { decideSafetyGate } from '@impl/safety-gate/gate'
      export const gate = decideSafetyGate(mapD9ResultToRveSignal(evaluateD9ColloquialLayer('통증 없음 몸 상태 정상')))
    ` },
  })
  const client = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))
  const generated = client.generateGoalTrainingProgram({
    goalMinutes: 45, dateChoice: { kind: 'DEADLINE', deadline: '2026-11-08' },
    today: '2026-10-11', generatedAt: '2026-10-11T00:00:00.000Z', trainingTimePreference: 'VARIES',
    availableDayCount: 5, experienceBand: 'EXPERIENCED', longerDurationConfirmed: true, safetyGate: client.gate,
  })
  assert.equal(generated.kind, 'ready')
  assert.equal(generated.program.days.at(-1).session.role, 'REST')
  const document = { ...client.syntheticGoalProgram(), program: generated.program }
  const history = { version: 1, entries: [] }
  const { index, parts } = JSON.parse(JSON.stringify(client.splitAccountGoalProgramCollection(document, history)))
  assert.ok([index, ...parts].every(validateAccountStateDocument))
  assert.deepEqual(joinAccountGoalProgramCollection(index, parts), { document, history })
  parts[0].data.id = 'sha256:' + '0'.repeat(64)
  assert.equal(joinAccountGoalProgramCollection(index, parts), null)
})
