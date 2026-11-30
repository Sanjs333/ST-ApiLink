import { normalizeCustomEndpoint, validateCustomSnapshot } from '../compat/custom-connection.js';
import { EXTRA_FIELDS, PROFILE_FIELD, draftFingerprint, normalizeMetadata, profileSource } from './state.js';
import { PROXY_AUTH_SOURCES } from './usage.js';

const connectionKeys = new Set(['id', 'name', 'mode', 'api', 'model', 'api-url', 'proxy', 'secret-id', 'custom-connection', 'prompt-post-processing', 'exclude', PROFILE_FIELD]);

/** Compare saved settings, not vault values or whichever connection is active now. */
export function profileDuplicateValue(profile, { proxies = [], vault, resolveSourceKey } = {}) {
    try {
        if (profile?.mode !== 'cc') return null;
        const excluded = new Set(profile.exclude ?? []);
        if (excluded.has('api') || excluded.has('model')) return null;
        const metadata = profile[PROFILE_FIELD] ? normalizeMetadata(profile[PROFILE_FIELD]) : null;
        const source = profileSource(profile);
        if (!source || (profile.api === 'google' ? 'makersuite' : profile.api) !== source) return null;
        const snapshot = profile['custom-connection'];
        let model = metadata?.model ?? profile.model;
        let fields = { ...metadata?.fields };
        let credential, auth = null;
        if (source === 'custom') {
            if (!snapshot || snapshot.excluded || excluded.has('custom-connection')) return null;
            const custom = validateCustomSnapshot(snapshot);
            const binding = custom.credential;
            if (binding.mode === 'unbound') return null;
            model = custom.settings.custom_model;
            fields = { ...custom.settings, custom_url: normalizeCustomEndpoint(custom.settings.custom_url) };
            delete fields.custom_model;
            credential = binding.mode === 'reference' ? { key: binding.key, id: binding.id }
                : binding.mode === 'legacy-custom' && binding.id ? { key: 'api_key_custom', id: binding.id } : null;
            auth = { ...custom.auth, ...(custom.auth.name ? { name: custom.auth.name.toLowerCase() } : {}) };
        } else {
            if (snapshot || (EXTRA_FIELDS[source] ?? []).some(field => !Object.hasOwn(fields, field))) return null;
            const key = resolveSourceKey?.(source, fields);
            credential = metadata?.credential ?? (!excluded.has('secret-id') && profile['secret-id'] && key ? { key, id: profile['secret-id'] } : null);
            if (credential && credential.key !== key) return null;
        }
        if (typeof model !== 'string' || !model.trim()) return null;
        if (credential && vault && !vault[credential.key]?.some(entry => entry.id === credential.id)) return null;
        const proxy = metadata?.proxy ?? (excluded.has('proxy') ? { mode: 'inherit' }
            : profile.proxy ? { mode: 'preset', name: profile.proxy } : { mode: 'none' });
        let proxyValue = { mode: proxy.mode };
        if (proxy.mode === 'preset') {
            const preset = proxies.find(item => item.name === proxy.name);
            if (!preset) return null;
            proxyValue = preset.url || preset.password ? { mode: 'preset', url: preset.url ?? '', password: preset.password ?? '' } : { mode: 'none' };
        }
        // Two profiles that merely inherit the current key are not known duplicates.
        if (!credential && source !== 'custom' && !(source === 'pollinations' && fields.pollinations_endpoint === 'anonymous')
            && !(proxyValue.url && PROXY_AUTH_SOURCES.has(source))) return null;
        const bindings = Object.fromEntries(Object.entries(profile).filter(([key]) => !connectionKeys.has(key) && !excluded.has(key)));
        return { source, model, fields, credential, auth, proxy: proxyValue, bindings };
    } catch { return null; }
}

/** Every member points to another matching profile, independent of list order or filters. */
export function indexDuplicateProfiles(profiles, options) {
    const firstByValue = new Map(), matches = new Map();
    for (const profile of profiles) {
        const value = profileDuplicateValue(profile, options);
        if (!value) continue;
        const fingerprint = draftFingerprint(value);
        const first = firstByValue.get(fingerprint);
        if (!first) firstByValue.set(fingerprint, profile);
        else if (profile.id !== first.id) {
            matches.set(profile.id, first);
            if (!matches.has(first.id)) matches.set(first.id, profile);
        }
    }
    return matches;
}
