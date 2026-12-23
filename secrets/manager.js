import { getRequestHeaders, eventSource } from '../../../../../script.js';
import { event_types } from '../compat/events.js';
import { SECRET_KEYS, secret_state, readSecretState, writeSecret } from '../compat/secrets.js';
import { customCredentialKeys as CUSTOM_CREDENTIAL_KEYS } from '../compat/host.js';
import { sha256 } from '../compat/libraries.js';
import { Popup, POPUP_RESULT, POPUP_TYPE, callGenericPopup } from '../../../../popup.js';
import { indexSecretReferences, referencingProfiles } from '../profiles/state.js';
import { sourceKey } from '../profiles/runtime.js';
import { createSecretSelection } from './selection.js';
import { element, button, field, dialog, searchInput, notify, showError, themedPopupOptions } from '../ui/common.js';
import { continuousList, bindListRow, createUsageControls } from '../ui/lists.js';
import { groupDuplicateSecrets, mergeDuplicateSecrets } from './deduplication.js';
import { requestSecretJson, scanSecretFingerprints } from './scanner.js';
import { matchesIdleDays, compareUsageTimes, describeUsage } from '../profiles/usage.js';
import { validateServiceAccountJson } from './service-account.js';

const SPECIAL_NAMES = {
    api_key_custom: 'Custom 兼容接口', api_key_makersuite: 'Google AI Studio',
    api_key_vertexai: 'Vertex AI Express', vertexai_service_account_json: 'Vertex AI 服务账号',
    api_key_claude: 'Claude', api_key_openai: 'OpenAI', api_key_openrouter: 'OpenRouter',
};
export const secretName = key => SPECIAL_NAMES[key] ?? key.replace(/^api_key_/, '');
export const MANAGED_SECRET_KEYS = Object.values(SECRET_KEYS).filter(key => key.startsWith('api_key_') || key === 'vertexai_service_account_json');
const tokenFor = entry => JSON.stringify([entry.key, entry.id]);

export function createSecretManager(runtime, onError = showError) {
    const sessions = new Set();
    let disposed = false;

    async function mutate(action, values) {
        const options = { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(values) };
        const response = await fetch('/api/secrets/' + action, options).catch(() => {
            throw Object.assign(new Error('无法连接酒馆的密钥接口，请检查连接后重试。'), { type: 'network' });
        });
        if (!response.ok) throw new Error('密钥操作失败，请重试。');
    }

    async function inspectSecret(action, values = {}, signal) {
        return requestSecretJson(action, { values, headers: getRequestHeaders(), signal });
    }

    async function fingerprint(entry, signal) {
        const data = await inspectSecret('find', { key: entry.key, id: entry.id }, signal);
        if (typeof data?.value !== 'string' || !data.value) throw new Error('密钥已不存在或无法读取，请重新识别。');
        try { return await sha256(data.value); }
        finally { data.value = ''; }
    }

    async function edit(entry, presentation) {
        const current = secret_state[entry.key]?.find(item => item.id === entry.id);
        if (!current) throw new Error('此密钥已不存在，请刷新列表。');
        const originalName = current.label?.trim() ?? '';
        const root = element('div', { class: 'cw-dialog cw-editor cw-secret-editor' });
        const label = element('input', { class: 'text_pole', value: current.label ?? '', placeholder: presentation.targetName ?? '密钥名称', autocomplete: 'off', 'aria-label': '密钥名称' });
        const value = element('textarea', { class: 'text_pole', rows: entry.key === SECRET_KEYS.VERTEXAI_SERVICE_ACCOUNT ? 10 : 3,
            readOnly: true, autocomplete: 'off', spellcheck: false, placeholder: '正在读取…', 'aria-label': '密钥内容' });
        const status = element('div', { class: 'cw-progress cw-note', role: 'status', 'aria-live': 'polite' });
        const valueStatus = element('div', { class: 'cw-progress cw-note', role: 'status' });
        const state = { closed: false, controller: new AbortController() };
        sessions.add(state);
        let saving = false, loaded = false, renamed = false;
        const copy = button('复制密钥内容', guarded(async () => {
            await navigator.clipboard.writeText(value.value);
            valueStatus.textContent = '已复制密钥内容。';
        }), '', { textOnly: true });
        copy.disabled = true;
        const changed = () => label.value.trim() !== originalName;
        const save = button('保存名称', async () => {
            const name = label.value.trim();
            if (saving || disposed || state.closed || !changed() || !name) return;
            try {
                saving = true;
                updateSave();
                status.textContent = '正在保存名称…';
                await mutate('rename', { key: entry.key, id: entry.id, label: name });
                await readSecretState();
                if (!secret_state[entry.key]?.some(item => item.id === entry.id && item.label === name)) {
                    throw new Error('未能确认名称已保存，请刷新密钥列表后重试。');
                }
                await eventSource.emit(event_types.SECRET_EDITED, entry.key);
                renamed = true;
                root.closest('dialog')?.querySelector('.popup-button-ok')?.click();
            } catch (error) { status.textContent = error.message; }
            finally { saving = false; updateSave(); }
        }, '', { textOnly: true, autoDisable: false });
        function updateSave() {
            const name = label.value.trim();
            label.disabled = saving;
            save.hidden = !changed() || !name;
            save.disabled = saving || save.hidden;
            save.setAttribute('aria-busy', String(saving));
        }
        label.addEventListener('input', () => {
            status.textContent = changed() && !label.value.trim() ? '请输入密钥名称。' : '';
            updateSave();
        });
        label.addEventListener('keydown', event => {
            if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
                event.preventDefault(); event.stopPropagation();
                if (!save.disabled) save.click();
            }
        });
        root.append(element('h3', { text: '编辑密钥' }),
            element('div', { class: 'cw-fields' }, [field('所属服务', element('span', { text: secretName(entry.key) })),
                field('记录 ID', element('span', { class: 'cw-secret-record-id', text: entry.id })), field('名称', label),
                field('关联方案', element('span', { text: presentation.referenceNames || '未被方案引用' })),
                field(entry.key === SECRET_KEYS.VERTEXAI_SERVICE_ACCOUNT ? 'Service Account JSON（只读）' : '密钥内容（只读）', value), valueStatus]),
            status, element('div', { class: 'cw-footer' }, [copy, save]));
        updateSave();
        try {
            const closed = dialog(root, { okButton: '关闭', onClosing: () => {
                if (saving && !renamed) return false;
                state.closed = true;
                state.controller.abort();
                value.value = '';
                loaded = false;
                copy.disabled = true;
                return true;
            } });
            void inspectSecret('find', { key: entry.key, id: entry.id }, state.controller.signal).then(data => {
                try {
                    if (state.closed || disposed) return;
                    if (typeof data?.value !== 'string') throw new Error('密钥已不存在或无法读取，请刷新后重试。');
                    value.value = data.value;
                    value.placeholder = '';
                    loaded = true;
                    copy.disabled = false;
                } finally { if (data) data.value = ''; }
            }).catch(error => {
                if (state.closed || disposed) return;
                value.placeholder = '无法读取密钥内容';
                valueStatus.textContent = error.status === 403 ? '查看密钥内容需要在酒馆 config.yaml 开启 allowKeysExposure: true，并重启酒馆。' : error.message;
            });
            await closed;
            if (renamed && !disposed) notify('密钥名称已保存。');
        } finally {
            state.closed = true;
            state.controller.abort();
            value.value = '';
            loaded = false;
            copy.disabled = true;
            sessions.delete(state);
        }
        function guarded(action) {
            return async () => { if (!loaded || state.closed || disposed) return; try { await action(); } catch { valueStatus.textContent = '复制失败，请选中内容手动复制。'; } };
        }
    }

    async function add(defaultKey = SECRET_KEYS.CUSTOM, allowedKeys = MANAGED_SECRET_KEYS) {
        if (disposed) return null;
        const root = element('div', { class: 'cw-dialog cw-editor cw-secret-editor' });
        const category = element('select', { class: 'text_pole' }, allowedKeys.map(key => new Option(secretName(key), key)));
        category.value = defaultKey;
        const label = element('input', { class: 'text_pole', placeholder: '例如：工作中转 / 本地服务', autocomplete: 'off' });
        const value = element('textarea', { class: 'text_pole', rows: 3, autocomplete: 'off', 'aria-label': '新密钥或服务账号 JSON' });
        const valueField = field('密钥', value);
        const note = element('div', { class: 'cw-note' });
        const status = element('div', { class: 'cw-progress cw-note', role: 'status', 'aria-live': 'polite' });
        let saving = false, created = null;
        const save = button('保存', async () => {
            if (saving || disposed) return;
            try {
                if (!label.value.trim() || !value.value.trim()) throw new Error('请输入密钥名称和内容。');
                const key = category.value;
                if (!allowedKeys.includes(key)) throw new Error('请选择有效的密钥服务。');
                const account = key === SECRET_KEYS.VERTEXAI_SERVICE_ACCOUNT;
                if (account) validateServiceAccountJson(value.value);
                saving = true;
                category.disabled = label.disabled = value.disabled = true;
                status.classList.remove('cw-important-note');
                status.textContent = account ? '格式校验通过，正在保存 JSON…' : '正在保存密钥…';
                updateFields();
                const id = await writeSecret(key, value.value.trim(), label.value.trim(), { activate: false });
                if (!id) throw new Error(account ? 'JSON 未能保存，请重试。' : '密钥未能保存，请重试。');
                created = { key, id };
                value.value = '';
                root.closest('dialog')?.querySelector('.popup-button-ok')?.click();
            } catch (error) {
                status.textContent = error?.message || '密钥未能保存，请重试。';
                status.classList.add('cw-important-note');
            } finally {
                saving = false;
                category.disabled = label.disabled = value.disabled = false;
                updateFields();
            }
        }, '', { textOnly: true, autoDisable: false });
        function updateFields() {
            const account = category.value === SECRET_KEYS.VERTEXAI_SERVICE_ACCOUNT;
            valueField.querySelector('span').textContent = account ? 'Service Account JSON' : '密钥';
            const action = saving ? '正在保存…' : account ? '验证并保存 JSON' : '保存';
            save.textContent = save.title = action;
            save.setAttribute('aria-label', action);
            save.setAttribute('aria-busy', String(saving));
            save.disabled = saving || !label.value.trim() || !value.value.trim() || !allowedKeys.includes(category.value);
            value.rows = account ? 8 : 3;
            value.placeholder = account ? '粘贴完整的服务账号 JSON' : '输入 API 密钥';
            note.textContent = account ? '保存前检查 JSON 格式、账号类型、必填字段和私钥格式。账号是否可用，请选择后检查连接。' : '';
            note.hidden = !account;
        }
        category.addEventListener('change', () => { status.textContent = ''; updateFields(); });
        for (const input of [value, label]) input.addEventListener('input', () => { status.textContent = ''; updateFields(); });
        root.append(element('h3', { text: '新增密钥' }), element('div', { class: 'cw-fields' }, [field('所属服务', category), field('名称', label), valueField]), note, status,
            element('div', { class: 'cw-footer' }, [save]));
        updateFields();
        await dialog(root, { okButton: '取消', onClosing: () => !saving || Boolean(created) });
        if (created && !disposed) notify('已添加密钥。');
        return created;
    }

    async function open({ onChoose = null, canChoose = () => true, isChosen = null, getChosen = () => runtime.currentCredential?.(), onNone = null, isNone = () => false, onRebind = null, allowedKeys = MANAGED_SECRET_KEYS, defaultKey = '', title = '管理 API 密钥', closeOnChoose = false } = {}) {
        if (disposed) return;
        const root = element('div', { class: 'cw-dialog cw-manager' });
        const list = element('div', { class: 'cw-list' });
        const progress = element('div', { class: 'cw-progress cw-note', role: 'status' });
        const count = element('span', { class: 'cw-note cw-bulk-count' });
        const hiddenSelectionNote = element('div', { class: 'cw-note cw-hidden-selection-note', hidden: true });
        const browseCount = element('span', { class: 'cw-note' });
        const selection = createSecretSelection();
        const state = { stop: false, busy: true, scanning: false, merging: false, deleting: false, closed: false, multi: false, controller: null };
        let loading = true;
        sessions.add(state);
        let query = '';
        let duplicateGroups = [];
        let referenceIndex = new Map();
        let connectingToken = null;
        const duplicateNotes = new Map();
        const duplicateSummary = element('div', { class: 'cw-note cw-dedup-summary', hidden: true });
        const cancelled = () => state.stop || state.closed || disposed;
        function discardDuplicates() { duplicateGroups = []; duplicateNotes.clear(); }
        const category = element('select', { class: 'text_pole', 'aria-label': '筛选密钥服务' }, [new Option('所有服务', ''), ...allowedKeys.map(key => new Option(secretName(key), key))]);
        category.value = allowedKeys.includes(defaultKey) ? defaultKey : '';
        const referencesFilter = element('select', { class: 'text_pole cw-reference-filter', 'aria-label': '筛选方案引用' }, [new Option('全部引用', ''), new Option('已被方案引用', 'referenced'), new Option('未被方案引用', 'unreferenced')]);
        const usageControls = createUsageControls({ kind: 'secret', onChange: () => render(true) });
        const search = searchInput('搜索密钥名称、服务或 ID', () => { query = search.value.trim().toLocaleLowerCase(); render(true); });
        category.addEventListener('change', () => render(true));
        referencesFilter.addEventListener('change', () => render(true));
        const rows = () => allowedKeys.flatMap(key => (secret_state[key] ?? []).map(entry => ({ key, id: entry.id, label: entry.label, active: entry.active })));
        const lastUsed = entry => runtime.usage?.secretTime(entry.key, entry.id) ?? null;
        const matchesBinding = (entry, current) => current?.key === entry.key && current.id === entry.id;
        const isCurrent = entry => isChosen ? Boolean(isChosen(entry)) : matchesBinding(entry, getChosen());
        const filtered = (entries = rows()) => {
            referenceIndex = indexSecretReferences(runtime.profiles(), sourceKey);
            const now = Date.now();
            const times = new Map(entries.map(entry => [entry, lastUsed(entry)]));
            const binding = isChosen ? null : getChosen();
            const current = new Set(entries.filter(isChosen ?? (entry => matchesBinding(entry, binding))));
            return entries.filter(entry => {
                const hasReferences = Boolean(referenceIndex.get(tokenFor(entry))?.length);
                return (!category.value || entry.key === category.value)
                    && (!query || [entry.label, secretName(entry.key), entry.id, ...(referenceIndex.get(tokenFor(entry)) ?? []).map(profile => profile.name)].join(' ').toLocaleLowerCase().includes(query))
                    && (!referencesFilter.value || (referencesFilter.value === 'referenced' ? hasReferences : !hasReferences))
                    && matchesIdleDays(times.get(entry), usageControls.days, now);
            }).sort((a, b) => compareUsageTimes(times.get(a), times.get(b), usageControls.oldestFirst)
                || Number(current.has(b)) - Number(current.has(a)));
        };
        let visibleSecrets = [];
        let revealCurrent = true;
        const guarded = action => async () => { try { await action(); } catch (error) { onError(error); } };
        const selectAll = element('input', { type: 'checkbox', title: '全选搜索结果', 'aria-label': '全选搜索结果', onchange: () => {
            if (!state.multi || state.busy) return;
            scroller.preservePosition(() => {
                for (const entry of visibleSecrets) if (selectAll.checked) selection.add(tokenFor(entry)); else selection.delete(tokenFor(entry));
                updateControls();
            });
        } });
        function setMulti(enabled) {
            if (state.busy || state.multi === enabled) return;
            scroller.preservePosition(() => {
                state.multi = enabled;
                if (!state.multi) selection.clear();
                usageControls.setMulti(state.multi);
                render();
            });
        }
        const multiToggle = button('多选', () => setMulti(!state.multi), 'cw-multi-toggle');
        const cancelMulti = button('取消', () => {
            setMulti(false);
            if (!state.multi) multiToggle.focus({ preventScroll: true });
        }, 'cw-bulk-footer-action');
        const addKey = button('新增密钥', guarded(async () => {
            if (await add(category.value || allowedKeys[0], allowedKeys)) { discardDuplicates(); render(); }
        }));
        async function renameByProfile(entries) {
            if (state.busy) return;
            state.busy = true; state.stop = false; updateControls();
            let completed = 0, failed = 0, retained = 0, confirmed = false;
            const renamed = [];
            try {
                await readSecretState();
                if (cancelled()) return;
                const index = indexSecretReferences(runtime.profiles(), sourceKey);
                const tokens = new Set(entries.map(tokenFor));
                const plan = rows().filter(entry => tokens.has(tokenFor(entry))).flatMap(entry => {
                    const suggestion = secretPresentation(entry, index.get(tokenFor(entry)) ?? []);
                    return suggestion.canRename ? [{ ...entry, name: suggestion.targetName, profileId: suggestion.targetProfileId }] : [];
                });
                if (!plan.length) { progress.textContent = '没有需要按方案名重命名的密钥；如需手动改名，请打开“编辑”。'; return; }
                const preview = element('div', { class: 'cw-dedup-confirm' }, [
                    element('h3', { text: '按方案名重命名' }),
                    element('p', { text: `将${state.multi ? '所选密钥' : '当前筛选结果'}中的 ${plan.length} 把仅被一个方案引用的密钥改为对应方案名称。` }),
                    element('ul', {}, plan.map(entry => element('li', { text: `${secretName(entry.key)}：${entry.label || '未命名密钥'} → ${entry.name}` }))),
                    element('p', { text: '共用密钥、未被引用及名称已一致的密钥会保留。' }),
                ]);
                if (await callGenericPopup(preview, POPUP_TYPE.CONFIRM, '', themedPopupOptions({ wide: true, okButton: '重命名', cancelButton: '取消' })) !== POPUP_RESULT.AFFIRMATIVE || cancelled()) return;
                confirmed = true;
                await readSecretState();
                const liveEntries = new Map(rows().map(entry => [tokenFor(entry), entry]));
                for (const item of plan) {
                    if (cancelled()) break;
                    const current = liveEntries.get(tokenFor(item));
                    const suggestion = current && secretPresentation(current, referencingProfiles(runtime.profiles(), item.key, item.id, sourceKey));
                    if (!current || current.label !== item.label || suggestion.targetProfileId !== item.profileId || suggestion.targetName !== item.name) { retained++; continue; }
                    progress.textContent = `正在重命名 ${completed + failed + retained + 1} / ${plan.length}…`;
                    try { await mutate('rename', { key: item.key, id: item.id, label: item.name }); renamed.push(item); completed++; }
                    catch { failed++; }
                }
                discardDuplicates();
                await readSecretState();
                const savedNames = new Map(rows().map(entry => [tokenFor(entry), entry.label]));
                for (const item of renamed) if (savedNames.get(tokenFor(item)) !== item.name) { completed--; failed++; }
                for (const key of new Set(plan.map(item => item.key))) await eventSource.emit(event_types.SECRET_EDITED, key);
            } finally {
                state.busy = false;
                if (confirmed) progress.textContent = `已重命名 ${completed} 把` + (failed ? `，${failed} 把失败，可重试` : '') + (retained ? `，${retained} 把因名称或引用变化保留` : '');
                render();
            }
        }
        const bulkRename = button('按方案名批量重命名', guarded(() => renameByProfile(state.multi
            ? rows().filter(entry => selection.has(tokenFor(entry))) : filtered())), 'cw-bulk-rename');
        function dismissDuplicateReview() {
            discardDuplicates();
            progress.textContent = '已退出查重结果，未合并密钥。';
            render();
            scanDuplicates.focus({ preventScroll: true });
        }
        const dismissDuplicates = button('取消', dismissDuplicateReview, 'cw-dedup-action', { textOnly: true });
        dismissDuplicates.title = '退出查重结果';
        const stopScan = button('停止识别', () => { state.stop = true; state.controller?.abort(); });
        const scanDuplicates = button('识别重复密钥', guarded(async () => {
            state.busy = true; state.scanning = true; state.stop = false;
            state.controller = new AbortController();
            const controller = state.controller;
            discardDuplicates(); updateControls();
            try {
                progress.textContent = '正在核对密钥读取权限…';
                // Search and category filters only affect browsing; compare the entire managed scope.
                const fingerprints = await scanSecretFingerprints(rows(), {
                    requestSecrets: inspectSecret, hash: sha256, signal: controller.signal,
                    onProgress: ({ completed, total }) => { progress.textContent = completed ? `正在识别 ${completed} / ${total}…` : total ? `正在批量读取 ${total} 把密钥…` : '没有需要比较的密钥。'; },
                });
                if (cancelled()) return;
                duplicateGroups = groupDuplicateSecrets(fingerprints);
                for (const group of duplicateGroups) {
                    duplicateNotes.set(tokenFor(group.keep), '重复密钥 · 保留此项');
                    for (const entry of group.duplicates) duplicateNotes.set(tokenFor(entry), '重复密钥 · 合并到「' + (group.keep.label || '未命名密钥') + '」');
                }
                const duplicates = duplicateGroups.flatMap(group => group.duplicates);
                referenceIndex = indexSecretReferences(runtime.profiles(), sourceKey);
                const references = new Set(duplicates.flatMap(entry => (referenceIndex.get(tokenFor(entry)) ?? []).map(profile => profile.id)));
                duplicateSummary.textContent = `${duplicateGroups.length} 组重复 · 可合并 ${duplicates.length} 把 · ${references.size} 个方案自动改绑`;
                progress.textContent = duplicates.length ? '已核对全部服务；仅合并同一服务下完整值相同的密钥，优先保留当前启用项。' : '未发现同一服务下完整值相同的重复密钥。';
            } catch (error) {
                discardDuplicates();
                if (!cancelled()) {
                    progress.textContent = error.message;
                }
            } finally {
                if (state.stop && !state.closed && !disposed) progress.textContent = '已停止识别，可重新识别。';
                state.controller = null; state.busy = false; state.scanning = false; render();
            }
        }));
        function stopMerge() {
            if (state.stop) return;
            state.stop = true;
            state.controller?.abort();
            progress.textContent = '正在中止合并，等待当前操作结束…';
            updateControls();
        }
        const mergeDuplicates = button('合并', guarded(async () => {
            if (state.merging) { stopMerge(); return; }
            if (!duplicateGroups.length || state.busy) return;
            const groups = structuredClone(duplicateGroups);
            state.busy = true; state.stop = false; updateControls();
            const affected = new Set();
            try {
                await readSecretState();
                if (cancelled()) return;
                const previewReferences = indexSecretReferences(runtime.profiles(), sourceKey);
                const confirmation = element('div', { class: 'cw-dedup-confirm' }, [
                    element('h3', { text: '合并重复密钥' }),
                    element('p', { text: '保留以下密钥，把重复项引用的方案自动改绑，再删除重复项。搜索和分类筛选不限制此次合并。' }),
                    element('ul', {}, groups.map(group => {
                        const references = new Set(group.duplicates.flatMap(entry => (previewReferences.get(tokenFor(entry)) ?? []).map(profile => profile.id)));
                        return element('li', { text: `${secretName(group.keep.key)}：保留「${group.keep.label || '未命名密钥'}」（${group.keep.id.slice(0, 8)}），合并 ${group.duplicates.length} 把重复项，${references.size} 个方案改绑` });
                    })),
                    element('p', { text: '方案的 API 地址授权会保留。密钥删除后无法撤销；核对或保存失败的项会保留。' }),
                ]);
                if (await callGenericPopup(confirmation, POPUP_TYPE.CONFIRM, '', themedPopupOptions({ wide: true, okButton: '合并', cancelButton: '取消' })) !== POPUP_RESULT.AFFIRMATIVE || cancelled()) return;
                state.merging = true;
                updateControls();
                const refreshMergeVault = async keys => {
                    const previous = secret_state;
                    await readSecretState();
                    if (!secret_state || secret_state === previous || keys.some(key => !Object.hasOwn(secret_state, key)
                        || (secret_state[key] !== null && !Array.isArray(secret_state[key])))) {
                        throw Object.assign(new Error('无法刷新密钥列表。'), { type: 'confirmation' });
                    }
                };
                progress.textContent = '正在刷新密钥列表…';
                await refreshMergeVault(groups.map(group => group.keep.key));
                let nextProgressUpdate = 0;
                const result = await mergeDuplicateSecrets({
                    groups, getProfiles: runtime.profiles, getVault: () => secret_state, resolveSourceKey: sourceKey,
                    shouldStop: cancelled,
                    verifyDuplicate: async (from, to) => {
                        const controller = new AbortController(); state.controller = controller;
                        try {
                            const [left, right] = await Promise.all([fingerprint(from, controller.signal), fingerprint(to, controller.signal)]);
                            return left === right;
                        } finally { controller.abort(); if (state.controller === controller) state.controller = null; }
                    },
                    rebindReferences: async (from, to) => {
                        const migration = await runtime.rebindSecret(from, to);
                        await onRebind?.(from, to);
                        return migration;
                    },
                    removeKey: async (key, id, keep) => {
                        const active = secret_state[key]?.find(entry => entry.active);
                        if (active?.id === id) {
                            if (!secret_state[key]?.some(entry => entry.id === keep.id)) throw new Error('保留的密钥已不存在，请重新识别。');
                            await mutate('rotate', { key, id: keep.id });
                            await refreshMergeVault([key]);
                            if (!secret_state[key]?.some(entry => entry.id === keep.id && entry.active)) throw new Error('未能保留当前启用的密钥，请重试。');
                            await eventSource.emit(event_types.SECRET_ROTATED, key);
                            if (!secret_state[key]?.some(entry => entry.id === keep.id) || referencingProfiles(runtime.profiles(), key, id, sourceKey).length) throw new Error('密钥引用已变更，请重新识别。');
                        }
                        if (cancelled()) return { skipped: true };
                        try { await mutate('delete', { key, id }); }
                        catch (error) {
                            if (error?.type === 'network') error.deleteMayHaveRun = true;
                            throw error;
                        }
                        return { confirmImmediately: !active || active.id === id };
                    },
                    confirmDeletes: batch => refreshMergeVault([...new Set(batch.map(entry => entry.key))]),
                    onProgress: ({ phase, index, total, confirmed }) => {
                        const now = performance.now();
                        if (phase !== 'verify' || now < nextProgressUpdate) return;
                        nextProgressUpdate = now + 150;
                        progress.textContent = `正在合并 ${index} / ${total} · 已确认删除 ${confirmed} 把`;
                    },
                });
                for (const entry of result.deletedEntries) {
                    selection.delete(tokenFor(entry));
                    affected.add(entry.key);
                }
                discardDuplicates();
                progress.textContent = `已合并删除 ${result.deleted} 把重复密钥，${result.migrated} 个方案改绑` + (result.failed ? `，${result.failed} 把未能确认合并` : '')
                    + (result.unconfirmed ? `，${result.unconfirmed} 把已尝试删除，结果待确认` : '')
                    + (result.retained ? `，${result.retained} 把因状态变化保留` : '') + (result.stopped ? (state.stop ? '，已中止' : '，已停止') : '');
                if (result.interruption) {
                    const reason = { timeout: '密钥核对请求超时', network: '与酒馆的连接已中断', confirmation: '无法刷新密钥列表' };
                    progress.textContent += `。${reason[result.interruption]}，请恢复连接后重新识别剩余重复项。`;
                }
                if (result.errors.some(error => error.phase === 'references')) progress.textContent += '。方案或连接改绑未确认保存，请检查连接后重试。';
            } catch (error) {
                if (!cancelled()) throw error;
            } finally {
                const wasMerging = state.merging;
                if (wasMerging && state.stop && duplicateGroups.length) {
                    discardDuplicates();
                    progress.textContent = '已中止合并，可重新识别。';
                }
                state.merging = false; state.busy = false; state.controller = null;
                try {
                    for (const key of affected) await eventSource.emit(event_types.SECRET_DELETED, key);
                } finally {
                    render();
                    if (wasMerging && !state.closed && !disposed) {
                        const nextControl = duplicateGroups.length ? mergeDuplicates : state.multi ? cancelMulti : root.closest('dialog')?.querySelector('.popup-button-ok');
                        nextControl?.focus({ preventScroll: true });
                    }
                }
            }
        }), 'cw-dedup-action', { textOnly: true, autoDisable: false });
        let nonePending = false;
        const noKey = onNone ? button('不使用密钥', guarded(async () => {
            nonePending = true;
            updateControls();
            try {
                const result = await onNone();
                progress.textContent = result?.message ?? (isNone() ? '当前连接不发送密钥' : '已取消不使用密钥，请选择密钥');
            } finally { nonePending = false; updateControls(); }
        })) : null;
        function stopBulkDelete() {
            if (state.stop) return;
            state.stop = true;
            progress.textContent = '正在中止删除，等待当前操作结束…';
            updateControls();
        }
        const bulkDelete = button('删除', guarded(async () => {
            if (state.deleting) { stopBulkDelete(); return; }
            if (!state.multi || state.busy) return;
            state.busy = true; state.stop = false;
            updateControls();
            const affected = new Set();
            const pendingDeletes = [];
            let completed = 0, failed = 0, retained = 0, confirmed = false;
            try {
                await readSecretState();
                if (cancelled()) return;
                const selected = rows().filter(entry => selection.has(tokenFor(entry)));
                if (!selected.length) throw new Error('请先勾选要删除的密钥。');
                const previewReferences = indexSecretReferences(runtime.profiles(), sourceKey);
                const snapshots = new Map(selected.map(entry => [tokenFor(entry), {
                    profiles: new Set((previewReferences.get(tokenFor(entry)) ?? []).map(profile => profile.id)),
                    active: Boolean(entry.active), current: isCurrent(entry), lastUsed: lastUsed(entry),
                }]));
                const references = new Set([...snapshots.values()].flatMap(snapshot => [...snapshot.profiles]));
                const currentCount = selected.filter(isCurrent).length;
                const defaultCount = selected.filter(entry => entry.active).length;
                const visible = new Set(filtered().map(tokenFor));
                const hidden = selected.filter(entry => !visible.has(tokenFor(entry))).length;
                const message = `删除 ${selected.length} 把密钥？`
                    + (references.size ? ` 有 ${references.size} 个方案引用它们，之后需要重新选择密钥。` : '')
                    + (currentCount ? ` 包含 ${currentCount} 把当前连接使用的密钥。` : '')
                    + (defaultCount ? ` 包含 ${defaultCount} 把服务默认密钥，删除后该服务可能改用其他密钥。` : '')
                    + (hidden ? ` 其中 ${hidden} 把不在当前筛选结果中。` : '');
                if (!await Popup.show.confirm('删除密钥', message, themedPopupOptions()) || cancelled()) return;
                confirmed = state.deleting = true;
                discardDuplicates();
                progress.textContent = '正在核对待删除的密钥…';
                updateControls();
                bulkDelete.focus({ preventScroll: true });
                await readSecretState();
                for (const entry of selected) {
                    if (cancelled()) break;
                    progress.textContent = `正在删除 ${completed + failed + retained + 1} / ${selected.length}…`;
                    try {
                        if (cancelled()) break;
                        const latest = rows().find(candidate => tokenFor(candidate) === tokenFor(entry));
                        if (!latest) { selection.delete(tokenFor(entry)); continue; }
                        const snapshot = snapshots.get(tokenFor(entry));
                        const newReference = referencingProfiles(runtime.profiles(), entry.key, entry.id, sourceKey).some(profile => !snapshot.profiles.has(profile.id));
                        // Confirmed deletions remain valid only while no new dependency or use appears.
                        if (newReference || (!snapshot.active && latest.active) || (!snapshot.current && isCurrent(latest))
                            || (lastUsed(latest) ?? 0) > (snapshot.lastUsed ?? 0)) { retained++; continue; }
                        await mutate('delete', { key: entry.key, id: entry.id });
                        pendingDeletes.push(entry); affected.add(entry.key); completed++;
                    }
                    catch { failed++; }
                }
            } finally {
                try {
                    await readSecretState();
                    const remaining = new Set(rows().map(tokenFor));
                    for (const entry of pendingDeletes) {
                        if (remaining.has(tokenFor(entry))) { completed--; failed++; }
                        else selection.delete(tokenFor(entry));
                    }
                    for (const key of affected) await eventSource.emit(event_types.SECRET_DELETED, key);
                } finally {
                    state.deleting = state.busy = false;
                    if (confirmed) progress.textContent = `已删除 ${completed} 把` + (failed ? `，${failed} 把失败，可重试` : '')
                        + (retained ? `，${retained} 把因引用或使用状态变化保留，请重新核对` : '') + (state.stop ? '，已中止' : '');
                    render();
                    if (confirmed && !state.closed && !disposed) {
                        (bulkDelete.disabled ? cancelMulti : bulkDelete).focus({ preventScroll: true });
                    }
                }
            }
        }), 'cw-bulk-footer-action', { textOnly: true, autoDisable: false });
        const scroller = continuousList(list, entry => {
                const token = tokenFor(entry);
                const checkbox = element('input', { type: 'checkbox', value: token, hidden: !state.multi, checked: selection.has(token), disabled: state.busy, 'aria-label': '选择 ' + (entry.label || '未命名密钥'), onchange: () => {
                    if (!state.multi || state.busy) return;
                    if (checkbox.checked) selection.add(token); else selection.delete(token);
                    updateControls(checkbox.closest('.cw-secret-row'));
                } });
                const refs = referenceIndex.get(token) ?? [];
                const presentation = secretPresentation(entry, refs);
                const statuses = [refs.length ? `${refs.length} 个方案引用` : '未被方案引用', ...(isCurrent(entry) ? ['当前连接使用'] : []), ...(entry.active ? ['该服务默认密钥'] : [])];
                const usage = describeUsage(lastUsed(entry));
                const info = element('div', { class: 'cw-row-info' }, [element('span', { class: 'cw-row-title', text: presentation.title, title: presentation.referenceNames || presentation.originalName })]);
                if (refs.length && presentation.originalName !== presentation.title) info.append(element('small', { class: 'cw-note', text: '密钥名：' + presentation.originalName }));
                info.append(element('small', { class: 'cw-note', text: [secretName(entry.key), entry.id.slice(0, 8), ...statuses].join(' · '), title: presentation.referenceNames }),
                    element('small', { class: 'cw-note cw-usage-note', text: '最近使用：' + usage.text, title: usage.title }));
                if (duplicateNotes.has(token)) info.append(element('small', { class: 'cw-warning', text: duplicateNotes.get(token) }));
                const actions = element('div', { class: 'cw-row-actions' });
                actions.append(button('编辑', guarded(async () => {
                    await edit(entry, presentation);
                    render();
                })));
                for (const child of actions.children) child.disabled = state.busy;
                return bindListRow(element('div', { class: 'cw-list-row cw-secret-row' }, [checkbox, info, actions]), {
                    label: presentation.title, isMulti: () => state.multi, isSelected: () => selection.has(token),
                    isDisabled: () => state.busy, canActivate: () => Boolean(onChoose && canChoose(entry)),
                    isCurrent: () => isCurrent(entry), isConnecting: () => connectingToken === token, onError,
                    toggleSelected: () => { if (selection.has(token)) selection.delete(token); else selection.add(token); updateControls(checkbox.closest('.cw-secret-row')); },
                    activate: async ({ keyboard }) => {
                        state.busy = true; connectingToken = token; updateControls();
                        let success = false;
                        try {
                            const result = await onChoose(entry);
                            if (result === false) { progress.textContent = '尚未选择密钥'; return; }
                            success = true;
                            progress.textContent = '已选择：' + presentation.title;
                        } finally {
                            state.busy = false; connectingToken = null; render(false);
                            if (success && !closeOnChoose) requestAnimationFrame(() => {
                                if (!state.closed && !disposed) scroller.reveal(token);
                            });
                            if (success && closeOnChoose) root.closest('dialog')?.querySelector('.popup-button-ok')?.click();
                            if (success && keyboard) list.querySelector('[aria-current="true"][tabindex="0"]')?.focus({ preventScroll: true });
                        }
                    },
                });
        }, { emptyText: '没有匹配的密钥', keyOf: tokenFor, batchSize: 20 });
        function updateControls(changedRow) {
            const matches = visibleSecrets;
            const inView = selection.visibleCount;
            const selected = selection.size;
            selectAll.checked = matches.length > 0 && inView === matches.length;
            selectAll.indeterminate = inView > 0 && inView < matches.length;
            selectAll.disabled = state.busy || !matches.length;
            const hidden = selected - inView;
            count.textContent = `共 ${matches.length} 把 · 已选 ${selected} 把`;
            hiddenSelectionNote.textContent = hidden ? `其中 ${hidden} 把不在当前筛选结果中；批量删除仍包含这些密钥。` : '';
            hiddenSelectionNote.hidden = !state.multi || !hidden;
            count.title = [count.textContent, hiddenSelectionNote.textContent].filter(Boolean).join(' · ');
            browseCount.textContent = `符合当前范围 ${matches.length} 把`;
            browseCount.hidden = state.multi;
            bulkControls.hidden = !state.multi;
            const popup = root.closest('dialog');
            const hasDuplicates = duplicateGroups.length > 0;
            const inDedupMode = hasDuplicates || state.merging;
            popup?.classList.toggle('cw-bulk-mode', state.multi);
            popup?.classList.toggle('cw-dedup-mode', inDedupMode);
            multiToggle.title = state.multi ? '退出多选' : '多选';
            multiToggle.setAttribute('aria-label', multiToggle.title);
            multiToggle.setAttribute('aria-pressed', String(state.multi));
            multiToggle.classList.toggle('active', state.multi);
            multiToggle.disabled = state.busy;
            bulkDelete.disabled = state.deleting ? state.stop : state.busy || !selected;
            const deleteLabel = state.deleting ? '中止' : '删除';
            if (bulkDelete.textContent !== deleteLabel) bulkDelete.textContent = deleteLabel;
            bulkDelete.setAttribute('aria-label', deleteLabel);
            bulkDelete.title = state.deleting ? '中止删除' : '删除';
            bulkRename.disabled = state.busy || !selection.canRename(state.multi);
            bulkRename.title = state.multi ? '按方案名批量重命名所选密钥（包含筛选隐藏的已选项）' : '按方案名批量重命名当前筛选结果';
            cancelMulti.hidden = state.deleting;
            cancelMulti.disabled = state.busy;
            addKey.disabled = scanDuplicates.disabled = search.disabled = category.disabled = referencesFilter.disabled = state.busy;
            usageControls.setDisabled(state.busy);
            stopScan.hidden = !state.scanning;
            duplicateSummary.hidden = !hasDuplicates;
            dismissDuplicates.hidden = !hasDuplicates || state.merging;
            dismissDuplicates.disabled = state.busy;
            mergeDuplicates.hidden = !inDedupMode;
            mergeDuplicates.disabled = state.merging ? state.stop : state.busy || !hasDuplicates;
            const mergeLabel = state.merging ? '中止' : '合并';
            if (mergeDuplicates.textContent !== mergeLabel) mergeDuplicates.textContent = mergeLabel;
            mergeDuplicates.setAttribute('aria-label', mergeLabel);
            mergeDuplicates.title = state.merging ? '中止合并' : '合并重复密钥';
            if (noKey) {
                const enabled = Boolean(isNone());
                noKey.disabled = state.busy || nonePending;
                noKey.classList.toggle('active', enabled);
                noKey.setAttribute('aria-pressed', String(enabled));
                noKey.title = enabled ? '取消不使用密钥' : '不使用密钥';
                noKey.setAttribute('aria-label', noKey.title);
            }
            if (changedRow?.cwRefreshState) {
                const checkbox = changedRow.querySelector('input[type="checkbox"]');
                checkbox.checked = selection.has(checkbox.value);
                changedRow.cwRefreshState();
                return;
            }
            for (const control of list.querySelectorAll('button, input[type="checkbox"]')) if (control.disabled !== state.busy) control.disabled = state.busy;
            for (const checkbox of list.querySelectorAll('input[type="checkbox"]')) {
                checkbox.hidden = !state.multi;
                checkbox.checked = selection.has(checkbox.value);
            }
            for (const row of scroller.loadedRows()) row.cwRefreshState?.();
        }
        function render(reset = false) {
            if (loading || state.closed || disposed) return;
            const entries = rows();
            visibleSecrets = filtered(entries);
            const all = new Set(), eligible = new Set();
            for (const entry of entries) {
                const key = tokenFor(entry), refs = referenceIndex.get(key);
                all.add(key);
                if (refs?.length === 1 && secretPresentation(entry, refs).canRename) eligible.add(key);
            }
            selection.refresh(all, new Set(visibleSecrets.map(tokenFor)), eligible);
            if (!state.busy) {
                scroller.setItems(visibleSecrets, { reset });
                if (revealCurrent && !reset) {
                    revealCurrent = false;
                    requestAnimationFrame(() => {
                        const chosen = getChosen();
                        if (!chosen || state.closed || disposed) return;
                        scroller.reveal(tokenFor(chosen));
                    });
                }
            }
            updateControls();
        }

        root.addEventListener('cw-action-settled', updateControls);
        const bulkControls = element('div', { class: 'cw-bulk', hidden: true }, [selectAll, count]);
        const footer = element('div', { class: 'cw-footer' }, [bulkDelete, cancelMulti, dismissDuplicates, mergeDuplicates]);
        root.append(element('div', { class: 'cw-header' }, [element('h3', { text: title }), browseCount, element('div', { class: 'cw-row-actions' }, [...(noKey ? [noKey] : []), scanDuplicates, stopScan, bulkRename, multiToggle, addKey])]),
            element('div', { class: 'cw-search-row' }, [search, category]),
            element('div', { class: 'cw-search-row cw-management-filters' }, [referencesFilter, usageControls.sortButton]),
            usageControls.filterRow, bulkControls, hiddenSelectionNote, duplicateSummary, list, progress, footer);
        progress.textContent = '正在读取密钥列表…';
        updateControls();
        const updateNoneState = () => { if (!state.closed && !disposed) render(); };
        const stateEvents = [event_types.CUSTOM_CONNECTION_CHANGED, event_types.CHATCOMPLETION_SOURCE_CHANGED, event_types.CONNECTION_PROFILE_LOADED, event_types.CONNECTION_PROFILE_CREATED, event_types.CONNECTION_PROFILE_UPDATED, event_types.CONNECTION_PROFILE_DELETED, event_types.SECRET_WRITTEN, event_types.SECRET_DELETED, event_types.SECRET_EDITED, event_types.SECRET_ROTATED].filter(Boolean);
        for (const type of stateEvents) eventSource.on(type, updateNoneState);
        const unsubscribeUsage = runtime.usage?.subscribe(updateNoneState);
        try {
            const closed = dialog(root, { onClosing: () => {
                if (disposed || state.closed) return true;
                if (state.merging) { stopMerge(); return false; }
                if (state.deleting) { stopBulkDelete(); return false; }
                if (duplicateGroups.length) {
                    if (!state.busy) dismissDuplicateReview();
                    return false;
                }
                return true;
            } });
            void readSecretState().then(() => {
                if (state.closed || disposed) return;
                loading = state.busy = false;
                progress.textContent = '';
                render();
            }).catch(error => {
                if (state.closed || disposed) return;
                progress.textContent = '密钥列表加载失败，请关闭后重试。';
                if (error?.message) progress.textContent += ` ${error.message}`;
            });
            await closed;
        } finally {
            state.closed = true; state.stop = true; state.controller?.abort(); discardDuplicates(); sessions.delete(state); scroller.cleanup();
            for (const type of stateEvents) eventSource.removeListener(type, updateNoneState);
            unsubscribeUsage?.();
        }
    }
    return { open, add,
        async remove(key, id) {
            if (disposed || !MANAGED_SECRET_KEYS.includes(key) || typeof id !== 'string' || !id) throw new Error('请选择有效的已保存密钥。');
            await mutate('delete', { key, id });
            await readSecretState();
            if (secret_state[key]?.some(entry => entry.id === id)) throw new Error('密钥未能删除，请重试。');
        },
        customKeys: CUSTOM_CREDENTIAL_KEYS, cleanup() { disposed = true; for (const state of sessions) { state.closed = true; state.stop = true; state.controller?.abort(); } },
    };
}

/** Derive display names without changing the native secret label or its identity. */
export function secretPresentation(entry, references = []) {
    const originalName = entry.label || '未命名密钥';
    const names = references.map(profile => profile.name?.trim() || '未命名方案');
    const targetName = references.length === 1 ? references[0].name?.trim() || null : null;
    const title = !names.length ? originalName : names.length === 1 ? names[0]
        : names.slice(0, 2).join('、') + (names.length > 2 ? ` 等 ${names.length} 个方案` : '') + ' · 共用密钥';
    return { title, originalName, referenceNames: names.join('、'),
        targetName, targetProfileId: targetName ? references[0].id : null,
        canRename: Boolean(targetName && targetName !== entry.label) };
}
