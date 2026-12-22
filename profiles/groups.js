import { PROFILE_FIELD, profileSource, draftFingerprint as stableGroupValue } from './state.js';
import { PROXY_AUTH_SOURCES } from './usage.js';

/** Parent membership is a link. Profiles still belong to exactly one group. */
function groupTree(groups) {
    const nodes = new Map(groups.map(group => [group.id, { ...group, children: [], count: group.profileIds.length }]));
    const roots = [];
    for (const node of nodes.values()) {
        const parent = nodes.get(node.parentId);
        if (parent) {
            parent.children.push(node);
            parent.count += node.count;
        } else roots.push(node);
    }
    return roots;
}

export function groupDestinations(groups) {
    return groupTree(groups).flatMap(parent => [parent, ...parent.children.map(child => ({
        ...child, parentName: parent.name, childName: child.name, name: `${parent.name} / ${child.name}`,
    }))]);
}

/** Keep usage order within connections and stable keys for continuous scrolling. */
export function buildProfileGroupRows(profiles, groups, { collapsed = new Set(), searching = false, multi = false, emptyGroupIds = [] } = {}) {
    if (!groups.length) return [...profiles];
    const membership = new Map();
    const groupsById = new Map();
    for (const group of groups) {
        groupsById.set(group.id, group);
        for (const id of group.profileIds) membership.set(id, group);
    }
    const buckets = new Map();
    for (const profile of profiles) {
        const group = membership.get(profile.id) ?? null;
        const key = group?.id ?? '';
        if (!buckets.has(key)) buckets.set(key, { group, profiles: [] });
        buckets.get(key).profiles.push(profile);
    }
    // Retained empty groups remain manageable; nonempty groups hidden by filters stay hidden.
    if (!searching) for (const id of emptyGroupIds) {
        const group = groupsById.get(id);
        if (group && !group.profileIds.length && !buckets.has(id)) buckets.set(id, { group, profiles: [] });
    }
    const roots = new Map();
    for (const bucket of buckets.values()) {
        const parent = groupsById.get(bucket.group?.parentId) ?? bucket.group;
        const key = parent?.id ?? '';
        if (!roots.has(key)) roots.set(key, { group: parent, profiles: [], children: [] });
        const root = roots.get(key);
        if (parent === bucket.group) root.profiles = bucket.profiles;
        else root.children.push(bucket);
    }
    const rows = [];
    function append({ group, profiles: members, children = [] }) {
        const expanded = !group || searching || multi || !collapsed.has(group.id);
        const count = members.length + children.reduce((total, child) => total + child.profiles.length, 0);
        rows.push({ id: `cw-group:${group?.id ?? 'ungrouped'}`, kind: 'group', group,
            profileIds: members.map(profile => profile.id), count, expanded });
        if (!expanded) return;
        rows.push(...members);
        for (const child of children) append(child);
    }
    for (const root of roots.values()) append(root);
    return rows;
}

export { stableGroupValue };

export function isGroupableProfile(profile) {
    return profile?.mode === 'cc' && !profile['custom-connection']?.excluded && !(profile.exclude ?? []).includes('api');
}

export function normalizeAddress(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
        const url = new URL(value.trim());
        if (!['http:', 'https:'].includes(url.protocol)) return null;
        url.username = ''; url.password = ''; url.hash = '';
        return url.href.replace(/\/+$/, '');
    } catch { return null; }
}

/** A group organizes destinations; credentials and all request settings belong to each profile. */
export function profileAddress(profile, proxyPresets = []) {
    const metadata = profile?.[PROFILE_FIELD];
    const snapshot = profile?.['custom-connection'];
    const source = profileSource(profile ?? {});
    const fields = { ...metadata?.fields, ...(!snapshot?.excluded ? snapshot?.settings : {}) };
    if (source === 'custom') return { address: normalizeAddress(fields.custom_url ?? profile?.['api-url']), sourceIfMissing: 'custom' };
    if (source === 'azure_openai') return { address: normalizeAddress(fields.azure_base_url), sourceIfMissing: 'azure_openai' };
    if (source === 'vertexai' && fields.vertexai_auth_mode === 'full') {
        const region = (fields.vertexai_region || 'us-central1').trim().toLowerCase();
        const host = region === 'global' ? 'aiplatform.googleapis.com' : `${region}-aiplatform.googleapis.com`;
        return { address: normalizeAddress(`https://${host}/v1`) };
    }
    const proxy = metadata?.proxy ?? (profile?.exclude?.includes('proxy') ? { mode: 'inherit' }
        : profile?.proxy ? { mode: 'preset', name: profile.proxy } : { mode: 'none' });
    if (proxy.mode === 'preset' && PROXY_AUTH_SOURCES.has(source)) {
        const preset = proxyPresets.find(entry => entry.name === proxy.name);
        const address = normalizeAddress(preset?.url);
        if (address) return { address };
        if (!preset || String(preset.url ?? '').trim()) return { address: null, sourceIfMissing: source };
    }
    if (proxy.mode === 'inherit' && PROXY_AUTH_SOURCES.has(source)) return { inheritedAddress: true, source };
    if (source === 'vertexai') return { address: 'https://aiplatform.googleapis.com/v1' };
    // Native services without a configured URL are identified by their source and endpoint settings.
    return { nativeSource: source, endpoint: fields[`${source}_endpoint`] ?? null,
        ...(source === 'workers_ai' ? { account: fields.workers_ai_account_id ?? '' } : {}) };
}

function equalProfileAddresses(leftAddress, rightAddress) {
    // Explicit URLs can be grouped across different API request formats.
    if (Object.hasOwn(leftAddress, 'address') || Object.hasOwn(rightAddress, 'address')) {
        return Boolean(leftAddress.address && rightAddress.address && leftAddress.address === rightAddress.address);
    }
    return stableGroupValue(leftAddress) === stableGroupValue(rightAddress);
}

export function sameProfileAddress(left, right, proxyPresets = []) {
    return left?.mode === 'cc' && right?.mode === 'cc'
        && equalProfileAddresses(profileAddress(left, proxyPresets), profileAddress(right, proxyPresets));
}

/** Keep every group available while suggesting the source profile's group when possible. */
export function suggestProfileGroups(profile, records, groups, proxyPresets = [], preferredProfileId = null) {
    const fixedAddress = entry => {
        if (!isGroupableProfile(entry)) return null;
        if (profileSource(entry) === 'custom' && !entry['custom-connection']?.settings && entry.exclude?.includes('api-url')) return null;
        const address = profileAddress(entry, proxyPresets);
        return address.address || address.nativeSource ? address : null;
    };
    const address = fixedAddress(profile);
    const preferredSource = records.find(entry => entry.id === preferredProfileId && isGroupableProfile(entry)) ?? null;
    if (!address) return { groups, defaultGroupId: groups.find(group => group.profileIds.includes(preferredProfileId))?.id ?? null, sourceProfile: preferredSource };
    const sameAddressProfiles = records.filter(entry => {
        const entryAddress = fixedAddress(entry);
        return typeof entry.name === 'string' && entry.name.trim() && entryAddress && equalProfileAddresses(address, entryAddress);
    });
    const sourceProfile = preferredSource ?? sameAddressProfiles[0] ?? null;
    const indexed = new Map(records.map(entry => [entry.id, entry]));
    const matching = groups.filter(group => group.profileIds.length && group.profileIds.every(id => {
        const memberAddress = fixedAddress(indexed.get(id));
        return memberAddress && equalProfileAddresses(address, memberAddress);
    }));
    const preferredGroup = groups.find(group => group.profileIds.includes(preferredProfileId));
    return { groups, defaultGroupId: preferredGroup?.id ?? (matching.length === 1 ? matching[0].id : null), sourceProfile };
}

export function modelVariant(profile, { model, name, id }) {
    const next = structuredClone(profile);
    if (typeof model !== 'string' || !model.trim() || model.length > 512 || /[\u0000-\u001f\u007f]/.test(model)) throw new Error('请输入有效的模型 ID（最多 512 个字符）。');
    next.id = id;
    next.name = name;
    next.model = model.trim();
    delete next['reasoning-template'];
    next.exclude = [...new Set([...(next.exclude ?? []).filter(field => field !== 'model'), 'reasoning-template'])];
    if (next[PROFILE_FIELD]) {
        next[PROFILE_FIELD].model = next.model;
        if (next[PROFILE_FIELD].source === 'custom') next[PROFILE_FIELD].fields.custom_model = next.model;
    }
    if (next['custom-connection'] && !next['custom-connection'].excluded) next['custom-connection'].settings.custom_model = next.model;
    return next;
}

/** Ignore stale IDs while retaining an empty group's name for later reuse. */
export function readProfileGroups(settings, profiles) {
    const available = new Set(profiles.map(profile => profile.id));
    const assigned = new Set(), groupIds = new Set();
    const result = [];
    for (const value of Array.isArray(settings?.groups) ? settings.groups : []) {
        if (!value || typeof value.id !== 'string' || !value.id || groupIds.has(value.id) || typeof value.name !== 'string' || !value.name.trim()) continue;
        groupIds.add(value.id);
        const profileIds = [...new Set(Array.isArray(value.profileIds) ? value.profileIds : [])].filter(id => available.has(id) && !assigned.has(id));
        profileIds.forEach(id => assigned.add(id));
        result.push({ id: value.id, name: value.name, profileIds, parentId: value.parentId });
    }
    // Only accept a direct link to a root, including when reading stale or cyclic data.
    const roots = new Set(result.filter(group => !groupIds.has(group.parentId)).map(group => group.id));
    for (const group of result) if (!roots.has(group.parentId)) delete group.parentId;
    return result;
}
