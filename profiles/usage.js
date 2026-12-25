const DAY_MS = 86_400_000;
const validTime = value => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
const secretToken = (key, id) => JSON.stringify([key, id]);

export function matchesIdleDays(timestamp, days, now = Date.now()) {
    if (!Number(days)) return true;
    const time = validTime(timestamp);
    return time !== null && now - time >= Number(days) * DAY_MS;
}

/** Unknown history always stays below dated records in either direction. */
export function compareUsageTimes(aTimestamp, bTimestamp, oldestFirst = false) {
    const a = validTime(aTimestamp), b = validTime(bTimestamp);
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
    return oldestFirst ? a - b : b - a;
}

export function describeUsage(timestamp, now = Date.now()) {
    const time = validTime(timestamp);
    if (time === null) return { text: '未记录', title: '尚未记录到可确认的聊天补全响应。' };
    const elapsed = Math.max(0, now - time);
    const text = elapsed < 60_000 ? '刚刚' : elapsed < 3_600_000 ? Math.floor(elapsed / 60_000) + ' 分钟前'
        : elapsed < DAY_MS ? Math.floor(elapsed / 3_600_000) + ' 小时前' : Math.floor(elapsed / DAY_MS) + ' 天前';
    return { text, title: new Date(time).toLocaleString() };
}

/** Only vault categories, record IDs and timestamps are persisted. */
export function createUsageHistory({ getSettings, save, now = Date.now }) {
    const subscribers = new Set();
    let disposed = false;
    function records(create = false) {
        const settings = getSettings();
        if (!settings || typeof settings !== 'object') return null;
        // Version 1 mixed profile loads and connection checks with actual use.
        if (create && (!settings.usage || settings.usage.version === 1)) settings.usage = { version: 2, profiles: {}, secrets: {} };
        const usage = settings.usage;
        if (usage?.version !== 2) return null;
        if (create) {
            if (!usage.profiles || typeof usage.profiles !== 'object' || Array.isArray(usage.profiles)) usage.profiles = {};
            if (!usage.secrets || typeof usage.secrets !== 'object' || Array.isArray(usage.secrets)) usage.secrets = {};
        }
        return usage;
    }
    function changed() {
        save();
        for (const listener of subscribers) { try { listener(); } catch { /* UI observers must not interrupt requests. */ } }
    }
    function record(kind, id, timestamp) {
        if (disposed || typeof id !== 'string' || !id || validTime(timestamp) === null) return false;
        const store = records(true)?.[kind];
        if (!store) return false;
        const previous = Object.hasOwn(store, id) ? validTime(store[id]) : null;
        if (previous !== null && previous >= timestamp) return false;
        Object.defineProperty(store, id, { value: timestamp, writable: true, enumerable: true, configurable: true });
        return true;
    }
    return {
        profileTime: id => { const store = records()?.profiles; return store && Object.hasOwn(store, id) ? validTime(store[id]) : null; },
        secretTime: (key, id) => { const store = records()?.secrets, token = secretToken(key, id); return store && Object.hasOwn(store, token) ? validTime(store[token]) : null; },
        recordRequest({ profileId, reference }, timestamp = now()) {
            const profileChanged = record('profiles', profileId, timestamp);
            const keyChanged = reference?.key && reference.id ? record('secrets', secretToken(reference.key, reference.id), timestamp) : false;
            if (profileChanged || keyChanged) changed();
        },
        mergeSecret(from, to) {
            const store = records()?.secrets;
            if (!store || disposed) return;
            const fromToken = secretToken(from.key, from.id), toToken = secretToken(to.key, to.id);
            const fromTime = Object.hasOwn(store, fromToken) ? validTime(store[fromToken]) : null;
            const toTime = Object.hasOwn(store, toToken) ? validTime(store[toToken]) : null;
            if (fromTime !== null && (toTime === null || fromTime > toTime) && record('secrets', toToken, fromTime)) changed();
        },
        prune(profiles, vault) {
            const usage = records();
            if (!usage || disposed) return;
            const profileIds = new Set(profiles.map(profile => profile.id));
            // A failed or partial vault read can omit categories. An explicit null means empty.
            const knownKeys = new Set(), secretIds = new Set();
            for (const [key, entries] of Object.entries(vault ?? {})) {
                if (entries !== null && !Array.isArray(entries)) continue;
                knownKeys.add(key);
                for (const entry of entries ?? []) secretIds.add(secretToken(key, entry.id));
            }
            let dirty = false;
            for (const id of Object.keys(usage.profiles ?? {})) if (!profileIds.has(id)) { delete usage.profiles[id]; dirty = true; }
            for (const token of Object.keys(usage.secrets ?? {})) {
                if (secretIds.has(token)) continue;
                let key;
                try { [key] = JSON.parse(token); } catch { continue; }
                if (knownKeys.has(key)) { delete usage.secrets[token]; dirty = true; }
            }
            if (dirty) changed();
        },
        subscribe(listener) { if (disposed) return () => {}; subscribers.add(listener); return () => subscribers.delete(listener); },
        cleanup() { disposed = true; subscribers.clear(); },
    };
}

export const PROXY_AUTH_SOURCES = new Set(['openai', 'claude', 'mistralai', 'makersuite', 'vertexai', 'deepseek', 'xai', 'zai', 'moonshot']);
const MULTILINE_CONNECTION_FIELDS = new Set(['custom_include_headers', 'custom_include_body', 'custom_exclude_body']);

/** Textareas normalize line endings without changing the saved connection. */
export function connectionFieldMatches(field, left, right) {
    if (MULTILINE_CONNECTION_FIELDS.has(field) && typeof left === 'string' && typeof right === 'string') {
        return left.replace(/\r\n?/g, '\n') === right.replace(/\r\n?/g, '\n');
    }
    return left === right;
}

/** Resolve the dispatched request, not the connection currently displayed in the UI. */
export function requestSecretReference(data, vault, resolveSourceKey, legacyCustomAuth) {
    if (!data || typeof data !== 'object' || data.dryRun || data.dry_run) return null;
    const source = data.chat_completion_source;
    if (typeof source !== 'string') return null;
    if (data.reverse_proxy && PROXY_AUTH_SOURCES.has(source)) return null;
    let key, id;
    if (source === 'custom' && (Object.hasOwn(data, 'custom_auth') || legacyCustomAuth)) {
        const envelope = Object.hasOwn(data, 'custom_auth') ? data.custom_auth : legacyCustomAuth;
        if (envelope?.version !== 1 || envelope.auth?.mode === 'none') return null;
        const credential = envelope.credential;
        if (credential?.mode === 'reference') { key = credential.key; id = credential.id; }
        else if (credential?.mode === 'legacy-custom' && credential.id) { key = 'api_key_custom'; id = credential.id; }
        else return null;
    } else {
        if (source === 'pollinations' && data.pollinations_endpoint === 'anonymous') return null;
        key = resolveSourceKey(source, data);
        if (!key) return null;
        // The native Vertex token is obtained using the active key or account.
        id = source !== 'vertexai' && data.secret_id
            ? data.secret_id : vault[key]?.find(entry => entry.active)?.id;
    }
    return typeof key === 'string' && typeof id === 'string' && vault[key]?.some(entry => entry.id === id) ? { key, id } : null;
}

/** Reject background requests that do not match the currently loaded connection. */
export function requestMatchesConnection(data, reference, connection) {
    if (data.chat_completion_source !== connection.source || data.model !== connection.model) return false;
    const proxied = PROXY_AUTH_SOURCES.has(connection.source);
    if ((data.reverse_proxy ?? '') !== (proxied ? connection.reverseProxy ?? '' : '')) return false;
    if (data.reverse_proxy && (data.proxy_password ?? '') !== (connection.proxyPassword ?? '')) return false;
    const usesVault = !data.reverse_proxy && !(connection.source === 'pollinations' && data.pollinations_endpoint === 'anonymous');
    if (usesVault && (reference?.key !== connection.credential?.key || reference?.id !== connection.credential?.id)) return false;
    for (const [field, value] of Object.entries(connection.fields)) {
        if (field === 'custom_model') continue; // Already checked in the request's model field.
        if (!connectionFieldMatches(field, data[field] ?? '', value) && !(field.startsWith('custom_') && field !== 'custom_url' && value.includes('{{'))) return false;
    }
    const auth = data.custom_auth?.auth;
    return !auth || auth.mode === connection.auth?.mode && (auth.name ?? '').toLowerCase() === (connection.auth?.name ?? '').toLowerCase();
}

async function hasGenerationResponse(response, requestedStream) {
    if (!response?.ok) return false;
    const type = response.headers.get('content-type') ?? '';
    if (!/^text\/event-stream\b/i.test(type) && !(requestedStream && !/\bjson\b/i.test(type))) {
        // Some hosts return HTTP 200 with an error object rather than an error status.
        const data = await response.clone().json();
        if (!data || data.error || data.quota_error || data.type === 'error') return false;
        return Boolean(data.choices?.length || data.candidates?.length || data.content?.length || data.text
            || data.message?.content?.length || data.message?.tool_calls?.length || data.message?.tool_plan);
    }
    // Observe only the beginning of a stream. Do not wait for EOF, and do not
    // retain message content. The host still reads its original response.
    const reader = response.clone().body?.getReader();
    if (!reader) return false;
    const decoder = new TextDecoder();
    let pending = '', bytes = 0;
    try {
        while (bytes < 128 * 1024) {
            const { done, value } = await reader.read();
            if (done) return false;
            bytes += value.byteLength;
            pending += decoder.decode(value, { stream: true });
            let boundary;
            while ((boundary = /\r?\n\r?\n/.exec(pending))) {
                const event = pending.slice(0, boundary.index);
                pending = pending.slice(boundary.index + boundary[0].length);
                if (/^event:\s*error\s*$/m.test(event)) return false;
                const payload = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
                if (!payload) continue;
                if (payload === '[DONE]') return false;
                const data = JSON.parse(payload);
                if (data?.error || data?.type === 'error' || data?.quota_error) return false;
                if (data?.choices?.length || data?.candidates?.length || /^(content[_-](?:block[_-])?(?:start|delta)|tool[_-])/.test(data?.type ?? '')) return true;
            }
        }
        return false;
    } finally { void reader.cancel().catch(() => {}); }
}

/** Observe only generation responses; return the exact fetch promise to the host. */
export function observeUsageRequests({ target, usage, getVault, resolveSourceKey, getLegacyCustomAuth, getProfileId, hasProfile, baseUrl, now = Date.now }) {
    if (!target || typeof target.fetch !== 'function') return () => {};
    let base;
    try { base = new URL(baseUrl); } catch { return () => {}; }
    const original = target.fetch;
    let stopped = false;
    function observedFetch(...args) {
        let reference = null, profileId = null, signal, stream;
        if (!stopped) {
            try {
                const [input, options] = args;
                signal = options?.signal ?? input?.signal;
                const method = options?.method ?? input?.method ?? 'GET';
                if (String(method).toUpperCase() === 'POST' && typeof options?.body === 'string' && !signal?.aborted) {
                    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input?.url, base);
                    if (url.origin === base.origin && url.protocol === base.protocol && url.host === base.host && url.pathname === '/api/backends/chat-completions/generate') {
                        const data = JSON.parse(options.body);
                        if (typeof data?.chat_completion_source === 'string' && !data.dryRun && !data.dry_run) {
                            stream = data.stream === true;
                            reference = requestSecretReference(data, getVault(), resolveSourceKey, getLegacyCustomAuth?.());
                            profileId = getProfileId?.(data, reference) ?? null;
                        }
                    }
                }
            } catch { /* Unsupported bodies and URLs remain unobserved. */ }
        }
        const dispatchedAt = reference || profileId ? now() : null;
        const result = Reflect.apply(original, this, args);
        if (reference || profileId) {
            void result.then(async response => {
                if (stopped || signal?.aborted || !await hasGenerationResponse(response, stream) || stopped || signal?.aborted) return;
                if (profileId && hasProfile && !hasProfile(profileId)) profileId = null;
                if (reference && !getVault()[reference.key]?.some(entry => entry.id === reference.id)) reference = null;
                usage.recordRequest({ profileId, reference }, dispatchedAt);
            }).catch(() => { /* History never changes the request outcome. */ });
        }
        return result;
    }
    target.fetch = observedFetch;
    return () => { stopped = true; if (target.fetch === observedFetch) target.fetch = original; };
}
