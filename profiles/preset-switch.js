import { draftFingerprint } from './state.js';

/** Match the host's /preset command, including renamed bindings that resolve by fuzzy match. */
function resolvePreset(manager, binding, Fuse) {
    const names = manager.getAllPresets();
    const normalized = binding.trim().toLowerCase();
    return names.find(name => name.trim().toLowerCase() === normalized)
        ?? new Fuse(names).search(binding)[0]?.item;
}

export function createPresetSwitchGuard({ getManager, settings, settingsToUpdate, Fuse, confirm }) {
    const fields = Object.entries(settingsToUpdate)
        .filter(([, binding]) => !binding[3])
        .map(([key, binding]) => [key, binding[1]]);
    let baseline;

    // Older presets omit fields, which the host inherits from the previous preset. The prompt
    // manager may also fill in missing system prompts when it applies an imported preset.
    function remember({ loaded = false } = {}) {
        const manager = getManager();
        const name = manager?.getSelectedPresetName();
        const saved = name && manager.getCompletionPresetByName(name);
        if (!saved) return;
        const inherited = new Map();
        for (const [key, field] of fields) {
            const omitted = saved[key] === undefined && key !== 'extensions';
            const normalized = loaded && (key === 'prompts' || key === 'prompt_order');
            if (omitted || normalized) {
                inherited.set(key, { original: draftFingerprint(saved[key]), value: draftFingerprint(settings[field]) });
            }
        }
        baseline = { name, inherited };
    }

    function collectChanges(current, saved) {
        const changes = {};
        for (const [key, field] of fields) {
            const value = settings[field];
            if (value === undefined) continue;
            const original = draftFingerprint(key === 'extensions' ? saved[key] ?? {} : saved[key]);
            const live = draftFingerprint(value);
            if (live === original) continue;
            const inherited = baseline?.name === current ? baseline.inherited.get(key) : null;
            if (inherited && inherited.original === original && inherited.value === live) continue;
            if (!inherited && original === undefined) continue;
            changes[key] = value;
        }
        return changes;
    }

    async function allow(profile) {
        if (profile?.mode !== 'cc' || profile.exclude?.includes('preset') || typeof profile.preset !== 'string' || !profile.preset.trim()) return true;
        const manager = getManager();
        const current = manager?.getSelectedPresetName();
        if (!current) return true;
        const target = resolvePreset(manager, profile.preset, Fuse);
        if (!target || target === current) return true;
        const saved = manager.getCompletionPresetByName(current);
        if (!saved || settings.preset_settings_openai !== current) throw new Error('当前聊天补全预设已变更，请重新选择后再切换。');

        const changes = collectChanges(current, saved);
        if (!Object.keys(changes).length) return true;
        const before = draftFingerprint(changes);
        const action = await confirm({ current, target, profile });
        if (action !== 'save' && action !== 'discard') return false;
        if (manager.getSelectedPresetName() !== current || settings.preset_settings_openai !== current
            || manager.getCompletionPresetByName(current) !== saved || before !== draftFingerprint(collectChanges(current, saved))) {
            throw new Error('当前预设已变更，请重新切换。');
        }
        if (action === 'discard') return true;

        // Preserve the preset's own connection fields. Reapplying the preset here could
        // overwrite the live connection before its separate unsaved-changes dialog.
        const preset = structuredClone({ ...saved, ...changes });
        try { await manager.savePreset(current, preset, { skipUpdate: true }); }
        catch (cause) { throw new Error('聊天补全预设保存失败，已停止切换。', { cause }); }
        Object.assign(saved, preset);
        if (manager.getSelectedPresetName() !== current || settings.preset_settings_openai !== current
            || Object.keys(collectChanges(current, saved)).length) throw new Error('保存期间当前预设已变更，已停止切换。');
        return true;
    }

    return { remember, allow };
}
