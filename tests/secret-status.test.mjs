import assert from 'node:assert/strict';
import test from 'node:test';
import { profileKeyReference, profileProblems, referencingProfiles, PROFILE_FIELD, emptyCustomConnection } from '../profiles/state.js';
import { createUsageHistory, observeUsageRequests } from '../profiles/usage.js';
import { rebindProfileSecret } from '../secrets/deduplication.js';
import { secretList, tokenFor } from '../secrets/list.js';

const sourceKey = source => 'api_key_' + source;
const custom = { key: 'api_key_custom', id: 'a' };
const other = { key: 'api_key_custom', id: 'b' };
const openai = { key: 'api_key_openai', id: 'a' };
const profile = { id: 'p', api: 'custom', name: 'Work', 'secret-id': 'b',
    'custom-connection': { credential: { mode: 'reference', ...custom } } };

test('filters, search and usage stay tied to service and ID across repeated renders', () => {
    const entries = [custom, other, openai].map(entry => ({ ...entry, label: 'Same label' }));
    const profiles = [profile, { id: 'p2', name: 'Shared', api: 'custom', 'secret-id': 'a' }];
    const options = { profiles, sourceKey, current: custom, chosen: other, secretName: key => key,
        lastUsed: entry => tokenFor(entry) === tokenFor(custom) ? 123 : null };
    const list = (referenceFilter, query = '') => secretList(entries, { ...options, referenceFilter, query }).visible;
    const all = list('');
    assert.deepEqual(list('unreferenced').map(tokenFor), [other, openai].map(tokenFor));
    assert.deepEqual(list('referenced'), [all[0]]);
    assert.deepEqual(list('', 'work'), [all[0]]);
    assert.deepEqual(list('unreferenced', 'work'), []);
    assert.deepEqual(list(''), all);
    assert.equal(all[0].lastUsed, 123);
    assert.equal(all[0].current, true);
    assert.equal(all[0].chosen, false);
    assert.equal(all[1].chosen, true);
    assert.equal(all[1].current, false);
    assert.equal(all[2].lastUsed, null);
    assert.deepEqual(all[0].references, profiles);
    assert.equal(secretList(entries, { ...options, chosen: null }).visible.some(row => row.chosen), false);
    profiles.length = 0;
    assert.equal(list('unreferenced')[0].lastUsed, 123);
    assert.deepEqual(list('referenced'), []);
});

test('excluded and keyless connections ignore stale IDs in validation, listing and merge', () => {
    const snapshot = emptyCustomConnection();
    const stale = { id: 'old', api: 'custom', 'secret-id': custom.id };
    const cases = [
        { ...stale, exclude: ['secret-id'] },
        { ...stale, 'custom-connection': { version: 1, excluded: true }, [PROFILE_FIELD]: { credential: custom } },
        { ...stale, 'custom-connection': snapshot },
        { ...stale, 'custom-connection': { ...snapshot, credential: { mode: 'none' } } },
        { ...stale, 'custom-connection': { ...snapshot, credential: { mode: 'legacy-custom', id: null } } },
    ];
    for (const entry of cases) {
        assert.equal(profileKeyReference(entry, sourceKey), null);
        assert.ok(!profileProblems(entry, {}, custom.key).some(message => message.includes('已删除')));
        assert.equal(rebindProfileSecret(entry, custom, other, sourceKey), null);
    }
    assert.deepEqual(referencingProfiles([...cases, profile], custom.key, custom.id, sourceKey), [profile]);
    assert.deepEqual(profileKeyReference(rebindProfileSecret(profile, custom, other, sourceKey), sourceKey), other);
    assert.deepEqual(profileKeyReference({ ...stale, [PROFILE_FIELD]: { credential: openai } }, sourceKey), openai);
});

test('history survives missing categories and only prunes confirmed removals', () => {
    const settings = {};
    const usage = createUsageHistory({ getSettings: () => settings, save() {} });
    usage.recordRequest({ reference: custom }, 123);
    usage.recordRequest({ reference: openai }, 456);
    usage.prune([], {});
    usage.prune([], { [openai.key]: [openai] });
    assert.equal(usage.secretTime(custom.key, custom.id), 123);
    usage.prune([], { [custom.key]: null });
    assert.equal(usage.secretTime(custom.key, custom.id), null);
    assert.equal(usage.secretTime(openai.key, openai.id), 456);
});

test('only generation responses count against the dispatched key, even after switching', async () => {
    const recorded = [];
    let response;
    const target = { fetch: async () => response };
    const vault = { [custom.key]: [custom, { ...other, active: true }] };
    const stop = observeUsageRequests({ target, baseUrl: 'https://test.invalid/', getVault: () => vault,
        resolveSourceKey: sourceKey, usage: { recordRequest: ({ reference }) => recorded.push(reference) } });
    const dispatch = async (data, stream = false) => {
        response = stream ? new Response(data, { headers: { 'content-type': 'text/event-stream' } }) : Response.json(data);
        const result = await target.fetch('/api/backends/chat-completions/generate', { method: 'POST', body: JSON.stringify({
            chat_completion_source: 'custom', stream, custom_auth: { version: 1, credential: { mode: 'reference', ...custom } },
        }) });
        assert.equal(result, response);
        await result.text();
        await new Promise(resolve => setImmediate(resolve));
    };
    for (const data of [{}, { type: 'error', text: 'failed' }, { error: true }, { quota_error: true }, { choices: [] }]) await dispatch(data);
    await dispatch('data: {"error":true}\n\n', true);
    assert.deepEqual(recorded, []);
    await dispatch({ choices: [{ message: { content: 'ok' } }] });
    await dispatch('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', true);
    assert.deepEqual(recorded, [custom, custom]);
    stop();
});
