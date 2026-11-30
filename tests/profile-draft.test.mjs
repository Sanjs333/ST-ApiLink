import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeCustomEndpoint, validateCustomSnapshot } from '../compat/custom-connection.js';
import { installCustomUrlUndo } from '../profiles/custom-url-undo.js';
import { captureMetadata, connectionDraftValue, draftFingerprint } from '../profiles/state.js';

const originalUrl = 'https://api.example.test/v1';
const reference = { mode: 'reference', key: 'api_key_custom', id: 'saved-key', endpoint: originalUrl };
const unbound = { mode: 'unbound' };

function createDraft({ credential = reference } = {}) {
    const settings = { chat_completion_source: 'custom', custom_url: originalUrl, custom_model: 'original-model' };
    const initialActive = { provider: null, models: { mode: 'discover' }, auth: { mode: 'bearer', required: false }, credential };
    let active = structuredClone(initialActive);
    let keyExists = true;
    const handlers = new Map();
    const undo = installCustomUrlUndo({
        root: {
            addEventListener: (type, listener, capture) => handlers.set(Boolean(capture), listener),
            removeEventListener: (type, listener, capture) => handlers.delete(Boolean(capture)),
        },
        getActive: () => active,
        getUrl: () => settings.custom_url,
        restore: credential => {
            if (!keyExists) throw new Error('Key not found');
            const metadata = captureMetadata(settings, settings.custom_model, { mode: 'none' });
            const result = validateCustomSnapshot({ version: 1, settings: metadata.fields, ...active, credential });
            const { provider, models, auth } = result;
            active = { provider, models, auth, credential: result.credential };
        },
    });
    function inputUrl(value) {
        const event = { target: { id: 'custom_api_url_text', value } };
        handlers.get(true)?.(event);
        // Mimic native Custom's input handler, between capture and bubble.
        if (value !== settings.custom_url) {
            const oldBinding = active.credential;
            settings.custom_url = value;
            let endpoint;
            try { endpoint = normalizeCustomEndpoint(value); } catch { /* Incomplete input. */ }
            active.credential = (oldBinding.mode === 'legacy-custom' && oldBinding.id || oldBinding.mode === 'reference' && oldBinding.endpoint !== endpoint)
                ? { ...unbound } : { ...oldBinding };
        }
        handlers.get(false)?.(event);
    }
    function fingerprint() {
        const { id, key = 'api_key_custom' } = active.credential;
        const metadata = captureMetadata(settings, settings.custom_model, { mode: 'none' }, id ? { id, key } : null);
        return draftFingerprint(connectionDraftValue({ mainApi: 'openai', metadata, customState: active }));
    }
    return { settings, inputUrl, fingerprint, undo, getActive: () => active, deleteKey: () => { keyExists = false; } };
}

test('editing and undoing the Custom URL restores the exact saved draft', () => {
    for (const credential of [reference, { mode: 'legacy-custom', id: reference.id }]) {
        const draft = createDraft({ credential });
        const baseline = draft.fingerprint();
        draft.inputUrl('');
        draft.inputUrl('https://other.example.test/v1');
        assert.deepEqual(draft.getActive().credential, unbound);
        assert.notEqual(draft.fingerprint(), baseline);

        draft.inputUrl(originalUrl);
        assert.deepEqual(draft.getActive().credential, credential);
        assert.equal(draft.fingerprint(), baseline);
    }
});

test('an interrupted edit does not restore an old key binding', () => {
    for (const interrupt of [
        draft => draft.undo.reset(),
        draft => draft.undo.cleanup(),
        draft => draft.deleteKey(),
        draft => { draft.getActive().credential = { ...unbound }; },
        draft => { draft.getActive().auth.required = true; },
    ]) {
        const draft = createDraft();
        draft.inputUrl('https://other.example.test/v1');
        interrupt(draft);
        draft.inputUrl(originalUrl);
        assert.deepEqual(draft.getActive().credential, unbound);
    }
});

test('textarea newline normalization is not an edit, but real content and model changes are', () => {
    const draft = createDraft();
    draft.settings.custom_include_body = 'field:\r\n  nested: true\r\n';
    const baseline = draft.fingerprint();
    draft.settings.custom_include_body = 'field:\n  nested: true\n';
    assert.equal(draft.fingerprint(), baseline);
    draft.settings.custom_model = 'another-model';
    assert.notEqual(draft.fingerprint(), baseline);
    draft.settings.custom_model = 'original-model';
    assert.equal(draft.fingerprint(), baseline);
    draft.settings.custom_include_body = 'field:\n  nested: false\n';
    assert.notEqual(draft.fingerprint(), baseline);
});
