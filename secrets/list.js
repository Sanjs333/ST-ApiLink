import { indexSecretReferences } from '../profiles/state.js';
import { matchesIdleDays, compareUsageTimes } from '../profiles/usage.js';

export const tokenFor = entry => JSON.stringify([entry.key, entry.id]);
export const matchesBinding = (entry, binding) => binding?.key === entry.key && binding.id === entry.id;

/** Keep filtering, sorting and lazy row rendering on the same snapshot. */
export function secretList(entries, { profiles, sourceKey, current, chosen = current, lastUsed, secretName,
    category, query, referenceFilter, days, oldestFirst, now = Date.now() }) {
    const index = indexSecretReferences(profiles, sourceKey);
    const all = entries.map(entry => ({
        ...entry,
        references: index.get(tokenFor(entry)) ?? [],
        current: matchesBinding(entry, current),
        chosen: matchesBinding(entry, chosen),
        lastUsed: lastUsed(entry),
    }));
    const visible = all.filter(entry => {
        if (category && entry.key !== category) return false;
        if (referenceFilter === 'referenced' && !entry.references.length) return false;
        if (referenceFilter === 'unreferenced' && entry.references.length) return false;
        if (!matchesIdleDays(entry.lastUsed, days, now)) return false;
        return !query || [entry.label, secretName(entry.key), entry.id, ...entry.references.map(profile => profile.name)]
            .join(' ').toLocaleLowerCase().includes(query);
    }).sort((a, b) => compareUsageTimes(a.lastUsed, b.lastUsed, oldestFirst) || Number(b.chosen) - Number(a.chosen));
    return { all, visible };
}
