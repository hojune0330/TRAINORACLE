import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAccountPlanCollectionHandler } from '../functions/_shared/account-plan-collection-handler.mjs';
import { accountPlanFingerprint, splitAccountPlanCollection } from '../functions/_shared/account-plan-collection-validator.mjs';
import { encryptAccountJournalDocument } from '../functions/_shared/account-journal-crypto.mjs';
import { importJournalKeyring } from '../functions/_shared/account-journal-handler.mjs';

const { build } = createRequire(new URL('../../app/package.json', import.meta.url))('esbuild');
const fixture = await build({
  stdin: { contents: `
    export { stateFixture } from "./src/domain/plan-beta-store.test-fixture";
    export { accountPlanEntry, emptyAccountPlanDocument } from "./src/domain/account/account-plan-document-schema";
    export { createPlannedSessionLogDraft } from "./src/domain/planned-session-link";
    export { advancePeriodizationContext, createInitialPeriodizationContext } from "./src/domain/periodization-lineage";
    export { deriveCandidateId, derivePairId } from "@impl/plan-generator/candidate-identity";
    export { bindCatalogSession } from "@impl/prescription/catalog-session-binding";`,
    resolveDir: fileURLToPath(new URL('../../app/', import.meta.url)), loader: 'ts' },
  tsconfig: fileURLToPath(new URL('../../app/tsconfig.json', import.meta.url)),
  platform: 'neutral', format: 'esm', bundle: true, write: false,
});
const app = await import('data:text/javascript;base64,' + Buffer.from(fixture.outputFiles[0].text).toString('base64'));
const ownerId = '11111111-1111-4111-8111-111111111111';
const first = '2026-07-01T01:00:00.000Z', second = '2026-07-11T01:00:00.000Z';
const ids = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const journalGuard = ids.map(documentId => ({ documentId, revision: 1 }));

function plan(lower, previous, at = previous ? second : first) {
  const state = app.stateFixture(), active = state.activePlan;
  state.generatedAt = at;
  state.intake.startDate = state.generatedAt.slice(0, 10);
  const inputs = { eventDistanceM: 5000, experience: 'DEVELOPING', availableSeconds: null,
    confirmedRequirements: [], fiveK: null, segmentPaces: [] };
  active.sessions = [1, 5].map(day => {
    const source = app.bindCatalogSession({ day, slot: 'AM', role: 'QUALITY', plannedEnergyIntent: 'LT_INTENT',
      prescription: { kind: 'RPE_TIME_RANGE', rpe: { minimum: 6, maximum: 7 },
        durationMinutes: { minimum: 30, maximum: 40 } } }, 'P-LT-C', inputs, true);
    assert.ok(source);
    const selected = lower ? app.bindCatalogSession(source, 'P-LT-C-LOWER', inputs, true) : source;
    assert.ok(selected);
    return selected;
  });
  const projected = { kind: active.candidateKind, eventDistanceM: active.eventDistanceM,
    selectedDetailedTemplateRef: null, selectedEnergyIntent: active.selectedEnergyIntent, sourceMode: active.sourceMode,
    selectionAuthority: 'SELF', frame: active.frame, sessions: active.sessions };
  active.candidateId = app.deriveCandidateId(active.candidateId, projected);
  active.pairId = app.derivePairId(active.pairId, active.candidateId,
    app.deriveCandidateId(active.candidateId.replace('beta:balanced:', 'beta:conservative:'), { ...projected, kind: 'CONSERVATIVE' }));
  state.periodization = previous ? app.advancePeriodizationContext(previous.periodization, at)
    : app.createInitialPeriodizationContext(active.candidateId, at);
  return state;
}

function document(state, history = []) {
  const doc = app.emptyAccountPlanDocument();
  const entry = item => app.accountPlanEntry({ state: item, evidence: null }, item.generatedAt);
  const current = entry(state);
  doc.data.plans = [...history.map(item => ({ ...entry(item), archivedAt: second })), current];
  doc.data.currentPlanId = current.planId;
  return doc;
}

function observations(before) {
  const savedAt = '2026-07-10T03:00:00.000Z', explicit = { provenance: 'EXPLICIT' };
  return before.activePlan.sessions.map((session, i) => {
    const draft = app.createPlannedSessionLogDraft(before, session, savedAt);
    return { id: 'synthetic-' + i, kind: 'post-session', date: draft.date, savedAt, syncState: 'local',
      title: '', memo: '', system: 'lt', distanceKm: '', durationMin: '', avgPace: '', rpe: 9,
      activityOutcome: 'COMPLETED', activitySlot: session.slot, painCheckStatus: 'NO_SIGNAL_REPORTED',
      fieldProvenance: { rpe: explicit, activityOutcome: explicit, activitySlot: explicit,
        painCheckStatus: explicit, plannedSessionLink: explicit }, plannedSessionLink: draft.link };
  });
}

async function gateway(now = () => new Date('2026-08-01T00:00:00Z')) {
  const material = await importJournalKeyring(JSON.stringify({ activeKeyId: 'fixture', keys: { fixture: btoa('a'.repeat(32)) } }));
  const parts = new Map(), receipts = new Map(), calls = { guarded: 0, reads: 0, writes: 0 };
  let index = null, confirmedGuard = journalGuard;
  const encrypt = (value, documentId) => encryptAccountJournalDocument(JSON.stringify(value), { ownerId, documentId }, material.active);
  const repo = {
    enabled: () => true, attestationStatus: () => ({ kind: 'ready' }),
    receipt: op => receipts.get(op) ?? null, readIndex: () => index,
    readPart: (kind, id) => parts.get(kind + id) ?? null,
    stage(input) {
      parts.set(input.partKind + input.partId, { part_kind: input.partKind, part_id: input.partId,
        plan_id: input.planId, content_hash: input.contentHash, metadata: input.metadata, payload: input.payload });
      return { kind: 'staged', partId: input.partId };
    },
    commit(input) {
      calls.writes++;
      const receipt = { ownerId, operationId: input.operationId, revision: input.expectedRevision + 1,
        indexFingerprint: input.indexFingerprint, requestFingerprint: input.requestFingerprint };
      index = { revision: receipt.revision, index_fingerprint: input.indexFingerprint, index_document: input.index, payload: input.payload };
      receipts.set(input.operationId, receipt);
      return { kind: 'committed', receipt };
    },
    commitReplan(input) {
      calls.guarded++;
      assert.deepEqual(input.journalGuard, confirmedGuard);
      return repo.commit(input);
    },
  };
  const handler = createAccountPlanCollectionHandler({ authenticate: async () => ({ ownerId, repo }), getMaterial: async () => material, now });
  const send = async input => {
    const response = await handler(new Request('https://synthetic.invalid/plan', { method: 'POST',
      headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' }, body: JSON.stringify(input) }));
    return [response.status, await response.json()];
  };
  async function prepare(doc) {
    const collection = splitAccountPlanCollection(doc);
    for (const part of [...collection.snapshots, ...collection.progress]) {
      assert.deepEqual(await send({ action: 'stage', ownerId, part }), [200, { kind: 'staged' }]);
    }
    return { ownerId, operationId: crypto.randomUUID(), expectedRevision: index?.revision ?? 0,
      previousIndexFingerprint: index?.index_fingerprint ?? null, previousCurrentPlanId: index?.index_document.currentPlanId ?? null,
      index: collection.index, legacy: null };
  }
  function journals(entries, revision = 1) {
    confirmedGuard = ids.map(documentId => ({ documentId, revision }));
    repo.readJournals = async (owner, requested) => {
      calls.reads++;
      assert.equal(owner, ownerId);
      return Promise.all(requested.map(async documentId => ({ user_id: ownerId, document_id: documentId,
        revision, deleted_at: null, encrypted_payload: await encrypt({ version: 2, state: 'FINALIZED', kind: 'JOURNAL',
          entry: entries[ids.indexOf(documentId)] }, documentId) })));
    };
  }
  return { repo, calls, journals, prepare, encrypt, submit: request => send({ action: 'commit', request }) };
}

test('first selection cannot use a staged parent or a new lower snapshot as its own evidence', async () => {
  const f = await gateway(), parent = plan(false);
  for (const doc of [document(plan(true)), document(plan(true, parent), [parent])]) {
    const request = await f.prepare(doc);
    assert.deepEqual(await f.submit(request), [422, { error: 'INVALID_DOCUMENT_UPDATE' }]);
  }
  assert.equal(f.calls.writes, 0);
});

async function legacySource(f, previous) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(JSON.stringify(['trainoracle.account.plan.v1', ownerId]))));
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Buffer.from(bytes.slice(0, 16)).toString('hex');
  const documentId = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  const legacy = { documentId, revision: 1, fingerprint: accountPlanFingerprint(previous) };
  f.repo.readLegacy = async () => ({ user_id: ownerId, document_id: documentId, deleted_at: null, revision: 1,
    encrypted_payload: await f.encrypt(previous, documentId) });
  return legacy;
}

test('exact legacy migration preserves an existing selection but cannot introduce a different one', async () => {
  const f = await gateway(), previous = document(plan(true));
  const legacy = await legacySource(f, previous);
  const other = document(plan(true, plan(false)));
  assert.deepEqual(await f.submit({ ...await f.prepare(other), legacy }), [422, { error: 'INVALID_DOCUMENT' }]);
  assert.equal((await f.submit({ ...await f.prepare(previous), legacy }))[0], 200);
  assert.equal(f.calls.writes, 1);
});

test('archiving a reduced plan does not clear the confirmed same-focus hold', async () => {
  const f = await gateway(), lower = plan(true), previous = document(lower);
  const legacy = await legacySource(f, previous);
  assert.equal((await f.submit({ ...await f.prepare(previous), legacy }))[0], 200);
  const archived = document(lower);
  archived.data.currentPlanId = null;
  archived.data.plans[0].archivedAt = second;
  assert.equal((await f.submit(await f.prepare(archived)))[1].kind, 'committed');
  assert.equal(f.calls.reads, 0);
  const draft = await f.prepare(document(plan(false, undefined, second), [lower]));
  assert.deepEqual(await f.submit(draft), [422, { error: 'JOURNAL_GUARD_REQUIRED' }]);
  f.journals(observations(lower));
  assert.deepEqual(await f.submit({ ...draft, journalGuard }), [422, { error: 'INVALID_DOCUMENT_UPDATE' }]);
  assert.equal(f.calls.reads, 1);
  assert.equal(f.calls.writes, 2);
});

test('a pain answer sent with the next plan reaches the server and leaves the ended plan unchanged', async () => {
  const f = await gateway(), sore = plan(true), main = sore.activePlan.sessions[0];
  sore.progress = [{ sessionDay: main.day, sessionSlot: main.slot, state: 'PAIN_CHECKIN' }];
  const previous = document(sore), legacy = await legacySource(f, previous);
  assert.equal((await f.submit({ ...await f.prepare(previous), legacy }))[0], 200);
  const archived = document(sore);
  archived.data.currentPlanId = null;
  archived.data.plans[0].archivedAt = second;
  assert.equal((await f.submit(await f.prepare(archived)))[1].kind, 'committed');
  f.journals(observations(sore).map(entry => ({ ...entry, rpe: 6 })));
  const unanswered = document(plan(false, undefined, second), [sore]);
  assert.deepEqual(await f.submit({ ...await f.prepare(unanswered), journalGuard }), [422, { error: 'INVALID_DOCUMENT_UPDATE' }]);
  const next = { ...plan(false, undefined, second), archivedPainAnswers: [{ answer: 'RECOVERED', answeredAt: second,
    signal: ['plan', sore.generatedAt, sore.activePlan.candidateId, main.day, main.slot].join('|') }] };
  const answered = document(next, [sore]);
  assert.equal((await f.submit({ ...await f.prepare(answered), journalGuard }))[1].kind, 'committed');
  assert.equal(answered.data.plans[0].progress[0].state, 'PAIN_CHECKIN');
});

test('ordinary restart without a reduced source does not request any journal content', async () => {
  const f = await gateway(), parent = plan(false);
  assert.equal((await f.submit(await f.prepare(document(parent))))[0], 200);
  f.journals(observations(parent));
  const draft = await f.prepare(document(plan(false, undefined, second), [parent]));
  assert.equal((await f.submit({ ...draft, journalGuard }))[1].kind, 'committed');
  assert.equal(f.calls.reads, 0);
  assert.equal(f.calls.guarded, 1);
});

for (const mode of ['restart', 'maintain']) {
  test('same-focus ' + mode + ' checks the current reduced frame even without a continuity marker', async () => {
    const f = await gateway(), lower = plan(true), previous = document(lower);
    const legacy = await legacySource(f, previous);
    assert.equal((await f.submit({ ...await f.prepare(previous), legacy }))[0], 200);
    const next = mode === 'restart' ? plan(false, undefined, second) : plan(true, lower);
    const draft = await f.prepare(document(next, [lower]));
    const entries = observations(lower);
    f.journals(entries);
    assert.deepEqual(await f.submit(draft), [422, { error: 'JOURNAL_GUARD_REQUIRED' }]);
    assert.equal(f.calls.reads, 0);
    const blocked = { ...draft, journalGuard };
    assert.deepEqual(await f.submit(blocked), [422, { error: 'INVALID_DOCUMENT_UPDATE' }]);
    assert.equal(f.calls.reads, 1);
    assert.equal(f.calls.writes, 1);
    assert.equal(f.calls.guarded, 0);
    // A correction must be reviewed at the new revisions, never silently substituted.
    f.journals([entries[0], { ...entries[1], rpe: 6 }], 2);
    assert.deepEqual(await f.submit(blocked), [409, { error: 'JOURNALS_CHANGED' }]);
    const reviewed = { ...await f.prepare(document(next, [lower])),
      journalGuard: ids.map(documentId => ({ documentId, revision: 2 })) };
    const committed = await f.submit(reviewed);
    assert.equal(committed[1].kind, 'committed');
    const reads = f.calls.reads;
    f.journals(entries, 3);
    assert.deepEqual(await f.submit(reviewed), committed);
    assert.equal(f.calls.reads, reads);
    assert.equal(f.calls.guarded, 1);
    assert.equal(f.calls.writes, 2);
  });
}

test('a future start is not proof that the second workout already happened', async () => {
  const f = await gateway(() => new Date(first)), parent = plan(false);
  assert.equal((await f.submit(await f.prepare(document(parent))))[0], 200);
  const draft = await f.prepare(document(plan(true, parent), [parent]));
  f.journals(observations(parent));
  assert.deepEqual(await f.submit({ ...draft, journalGuard }), [422, { error: 'REPLAN_SOURCE_REQUIRED' }]);
  assert.equal(f.calls.writes, 1);
});

test('only the current confirmed parent and exact journal facts authorize a new lower dose; replay is receipt-first', async () => {
  const f = await gateway(), parent = plan(false), lower = plan(true, parent);
  const [status] = await f.submit(await f.prepare(document(parent)));
  assert.equal(status, 200);
  const draft = await f.prepare(document(lower, [parent]));
  const request = { ...draft, journalGuard };
  const entries = observations(parent);
  assert.deepEqual(await f.submit(draft), [422, { error: 'JOURNAL_GUARD_REQUIRED' }]);
  f.journals(entries, 2);
  assert.deepEqual(await f.submit(request), [409, { error: 'JOURNALS_CHANGED' }]);
  f.journals(entries);
  assert.deepEqual(await f.submit({ ...draft, journalGuard: journalGuard.slice(0, 1) }), [422, { error: 'REPLAN_SOURCE_REQUIRED' }]);
  f.journals([entries[0], { ...entries[1], rpe: 4 }]);
  assert.deepEqual(await f.submit(request), [422, { error: 'REPLAN_SOURCE_REQUIRED' }]);
  f.journals([entries[0], { ...entries[1], savedAt: '2026-07-12T01:00:00.000Z' }]);
  assert.deepEqual(await f.submit(request), [422, { error: 'REPLAN_SOURCE_REQUIRED' }]);
  assert.equal(f.calls.writes, 1);
  f.journals(entries);
  const guarded = f.repo.commitReplan;
  f.repo.commitReplan = () => ({ kind: 'conflict' });
  assert.deepEqual(await f.submit(request), [200, { kind: 'conflict' }]);
  assert.equal(f.calls.writes, 1);
  f.repo.commitReplan = guarded;
  const committed = await f.submit(request);
  assert.equal(committed[0], 200);
  assert.equal(committed[1].kind, 'committed');
  const reads = f.calls.reads;
  f.journals(entries, 2);
  assert.deepEqual(await f.submit(request), committed);
  assert.equal(f.calls.reads, reads);
  assert.equal(f.calls.guarded, 1);
  lower.progress = [{ sessionDay: 1, sessionSlot: 'AM', state: 'COMPLETED' }];
  assert.equal((await f.submit(await f.prepare(document(lower, [parent]))))[0], 200);
  assert.equal(f.calls.reads, reads);
  assert.equal(f.calls.writes, 3);
});
