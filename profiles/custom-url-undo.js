import { normalizeCustomEndpoint } from '../compat/custom-connection.js';
import { draftFingerprint } from './state.js';

/** Preserve the old binding only across an uninterrupted edit back to the very same URL. */
export function installCustomUrlUndo({ root = document, getActive, getUrl, restore }) {
    let pending = null;
    let edits = new WeakMap();
    const contextOf = active => draftFingerprint([active.provider?.id ?? null, active.auth]);

    function beforeInput(event) {
        if (event.target?.id !== 'custom_api_url_text') return;
        const active = getActive();
        if (!active) { pending = null; return; }
        const url = getUrl();
        const { credential } = active;
        const context = contextOf(active);
        if (pending && (pending.active !== active || pending.unbound !== credential || pending.context !== context || pending.lastUrl !== url)) pending = null;
        if (url === event.target.value) return;
        if (pending) { edits.set(event, pending); return; }
        if (!credential?.id || !['reference', 'legacy-custom'].includes(credential.mode)) return;
        try {
            const endpoint = normalizeCustomEndpoint(url);
            if (credential.mode === 'reference' && credential.endpoint !== endpoint) return;
        } catch { return; }
        edits.set(event, { active, context, url, credential: structuredClone(credential) });
    }

    function afterInput(event) {
        const edit = edits.get(event);
        if (!edit) return;
        edits.delete(event);
        const active = getActive();
        const url = getUrl();
        pending = null;
        // The host must actually have cleared the binding while handling this input.
        if (active !== edit.active || active.credential?.mode !== 'unbound' || contextOf(active) !== edit.context || url !== event.target.value) return;
        if (url !== edit.url) {
            pending = { ...edit, unbound: active.credential, lastUrl: url };
            return;
        }
        // Reuse native validation; deleted keys or invalid tuples stay unbound.
        try { restore(edit.credential); } catch { /* The previous key must be selected again. */ }
    }

    function reset() { pending = null; edits = new WeakMap(); }
    root.addEventListener('input', beforeInput, true);
    root.addEventListener('input', afterInput);
    return {
        reset,
        cleanup() {
            reset();
            root.removeEventListener('input', beforeInput, true);
            root.removeEventListener('input', afterInput);
        },
    };
}
