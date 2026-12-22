import { element, button, dialog, field, notify, showError } from '../ui/common.js';
import { installModelPicker } from '../models/picker.js';
import { CUSTOM_MODEL_SOURCES } from '../models/custom.js';
import { buildProfileGroupRows, groupDestinations, isGroupableProfile } from './groups.js';

const sourceOf = profile => profile['connection-workbench']?.source ?? (profile.api === 'google' ? 'makersuite' : profile.api);
const closeEditor = root => root.closest('dialog')?.querySelector('.popup-button-ok')?.click();

function defaultGroupName(profile) {
    if (typeof profile.name === 'string' && profile.name.trim()) return profile.name.trim();
    const address = profile['connection-workbench']?.fields?.custom_url ?? profile['custom-connection']?.settings?.custom_url ?? profile['api-url'];
    if (address) {
        try { return new URL(address).host; } catch { /* Use a readable saved name for older records. */ }
    }
    return CUSTOM_MODEL_SOURCES[sourceOf(profile)]?.label ?? profile.name ?? '我的连接';
}

export function createProfileGroupControls({ runtime, models = null, onChange = () => {}, onEdit = async () => {}, onSaved = null, onReplaceKey = async () => {},
    getSelectedIds = () => [], setSelected = () => {}, getMulti = () => false, getSearching = () => false, clearSearch = () => {}, isBusy = () => false, onError = showError } = {}) {
    const collapsed = new Set();
    const headingControls = new Map();
    let actionBusy = false;
    let filterSignature = '';
    let groupNames = new Map();
    let visibleGroupIds = null;
    const filter = element('select', { class: 'text_pole cw-group-filter', 'aria-label': '筛选分组',
        onchange: () => onChange(true) });
    const report = error => { try { onError(error); } catch { /* Keep the dialog usable after reporting. */ } };
    async function act(callback) {
        if (actionBusy || isBusy()) return;
        actionBusy = true;
        update();
        try { await callback(); } catch (error) { report(error); }
        finally { actionBusy = false; onChange(); }
    }
    const selectedProfiles = () => {
        const ids = new Set(getSelectedIds());
        return runtime.profiles().filter(profile => ids.has(profile.id));
    };
    const groupMemberIds = group => [...new Set(runtime.groups()
        .filter(entry => entry.id === group.id || entry.parentId === group.id)
        .flatMap(entry => entry.profileIds))];
    const preferredProfile = profiles => profiles.find(profile => profile.id === runtime.selected()?.id) ?? profiles[0];

    function memberPicker(group, selected) {
        const groups = groupDestinations(runtime.groups());
        const originalIds = new Set(selected.map(profile => profile.id));
        const childIds = new Set(groups.filter(entry => group && entry.parentId === group.id).map(entry => entry.id));
        const selection = element('select', { class: 'text_pole', multiple: true, size: 1,
            'aria-label': '选择连接', 'data-placeholder': '请选择（可多选）' });
        const folders = element('optgroup', { label: '连接组' });
        const available = element('optgroup', { label: group ? '组内及未分组连接' : '未分组连接' });
        const other = element('optgroup', { label: '从其他组移入' });
        const profileOptions = new Map();
        const folderOptions = new Map();
        const byId = new Map(runtime.profiles().map(profile => [profile.id, profile]));
        for (const entry of groups) {
            if (group?.parentId || entry.id === group?.id || entry.children.length) continue;
            const current = childIds.has(entry.id);
            const label = current ? entry.childName : entry.name;
            const option = new Option(`${label} (${entry.count})`, entry.id, false, current);
            option.dataset.cwFolder = '';
            option.dataset.cwSearch = entry.profileIds.map(id => byId.get(id)?.name).join(' ');
            folderOptions.set(entry.id, option);
            if (entry.parentId && !current) other.append(option);
            else folders.append(option);
        }
        for (const profile of byId.values()) {
            if (!isGroupableProfile(profile) && !originalIds.has(profile.id)) continue;
            const owner = runtime.groupFor(profile);
            const external = owner && owner.id !== group?.id;
            const label = external ? `${owner.name} / ${profile.name}` : profile.name;
            const option = new Option(label, profile.id, false, originalIds.has(profile.id));
            option.dataset.cwSearch = [profile.api, profile.model].join(' ');
            profileOptions.set(profile.id, option);
            (external ? other : available).append(option);
        }
        for (const section of [available, folders, other]) if (section.childElementCount) selection.append(section);
        selection.disabled = !selection.options.length;
        if (folderOptions.size) selection.dataset.placeholder = '选择连接或连接组（可多选）';
        const selectedIds = options => [...options.values()].filter(option => option.selected).map(option => option.value);
        const changed = (ids, original) => ids.length !== original.size || ids.some(id => !original.has(id));
        const ids = () => selectedIds(profileOptions);
        const nested = () => selectedIds(folderOptions);
        let previous = new Set();
        let base = null;
        let candidates = [];
        const same = button('选中同地址连接', () => {
            for (const profile of candidates) profileOptions.get(profile.id).selected = true;
            selection.dispatchEvent(new Event('change', { bubbles: true }));
        }, 'cw-same-address', { textOnly: true });
        function refreshSelection() {
            // Selecting a folder preserves its members instead of moving their profiles out.
            for (const entry of groups) {
                const folder = folderOptions.get(entry.id);
                if (!folder) continue;
                for (const id of entry.profileIds) {
                    const option = profileOptions.get(id);
                    if (!option) continue;
                    if (folder.selected) option.selected = false;
                    if (option.hidden !== folder.selected) option.hidden = folder.selected;
                }
            }
            const current = ids();
            const added = current.find(id => !previous.has(id));
            previous = new Set(current);
            if (added || !previous.has(base?.id)) base = byId.get(added ?? current.at(-1));
            candidates = base ? runtime.groupCandidates(base).filter(profile => profileOptions.has(profile.id) && !previous.has(profile.id)) : [];
            same.hidden = !candidates.length;
            same.textContent = `同地址全选 (+${candidates.length})`;
            same.title = base ? `选中与「${base.name}」地址相同的未分组连接` : '';
        }
        selection.addEventListener('change', refreshSelection);
        refreshSelection();
        const control = element('div', { class: 'cw-field' }, [
            element('div', { class: 'cw-field-heading' }, [element('span', { text: '选择连接' }), same]), selection,
        ]);
        return { control, selection, ids, nested, changed: () => changed(ids(), originalIds) || changed(nested(), childIds) };
    }

    async function editGroup(group = null) {
        const memberIds = new Set(group?.profileIds);
        const members = runtime.profiles().filter(profile => memberIds.has(profile.id));
        const selected = group ? members : getMulti() ? selectedProfiles() : [];
        const initial = preferredProfile(selected);
        const picker = memberPicker(group, selected);
        const root = element('div', { class: 'cw-dialog cw-editor cw-group-editor' });
        const name = element('input', { class: 'text_pole', value: group?.name ?? (initial ? defaultGroupName(initial) : ''),
            maxLength: 128, autocomplete: 'off', 'aria-label': '分组名称' });
        const status = element('div', { class: 'cw-progress cw-note', role: 'status' });
        const save = button('保存', async () => {
            try {
                let result;
                if (!group) {
                    result = await runtime.createGroup(name.value.trim(), picker.ids(), picker.nested());
                    update();
                    clearSearch();
                    filter.value = result.id;
                } else if (picker.changed()) {
                    result = await runtime.saveGroup(group.id, name.value.trim(), picker.ids(), picker.nested());
                } else result = await runtime.renameGroup(group.id, name.value.trim());
                collapsed.delete(result.id);
                onChange(true);
                closeEditor(root);
                notify(group ? '分组已保存。' : '分组已创建。');
            } catch (error) { status.textContent = error.message; }
        }, '', { textOnly: true });
        function updateSave() {
            save.disabled = !name.value.trim() || Boolean(group && name.value.trim() === group.name && !picker.changed());
        }
        picker.selection.addEventListener('change', () => { status.textContent = ''; updateSave(); });
        name.addEventListener('input', () => { status.textContent = ''; updateSave(); });
        save.addEventListener('cw-action-settled', updateSave);
        const controls = [save];
        let replaceAfterClose = false;
        root.append(element('h3', { text: group ? '管理分组' : '新建分组' }), field('分组名称', name), picker.control);
        if (group) {
            root.classList.add('cw-group-manager');
            const member = element('select', { class: 'text_pole', 'aria-label': '选择要编辑的连接方案' },
                members.map(profile => new Option(profile.name, profile.id)));
            if (initial) {
                member.value = initial.id;
                root.append(field('编辑组内连接', member));
            }
            const edit = button('编辑', async () => {
                const base = runtime.profiles().find(profile => profile.id === member.value && runtime.groupFor(profile)?.id === group.id);
                if (!base) { status.textContent = '此分组已没有可用的方案。'; return; }
                try { await onEdit(base); onChange(); }
                catch (error) { status.textContent = error.message; }
            }, '', { textOnly: true });
            edit.disabled = !initial;
            const remove = button('解散分组', async () => {
                try { await runtime.removeGroup(group.id); update(); onChange(); closeEditor(root); notify('分组已解散，连接和密钥已保留。'); }
                catch (error) { status.textContent = error.message; }
            }, '', { textOnly: true });
            const replaceKey = button('更换组内密钥', () => {
                replaceAfterClose = true;
                closeEditor(root);
            }, '', { textOnly: true });
            replaceKey.disabled = groupMemberIds(group).length === 0;
            controls.unshift(edit, replaceKey, remove);
        }
        root.append(status, element('div', { class: 'cw-footer' }, controls));
        updateSave();
        await dialog(root, { searchableSelects: 'select' });
        if (replaceAfterClose) await onReplaceKey(groupMemberIds(group));
    }

    async function assignSelected() {
        const profiles = selectedProfiles();
        if (!profiles.length) throw new Error('请先勾选需要归组的方案。');
        const root = element('div', { class: 'cw-dialog cw-editor cw-group-editor' });
        const target = element('select', { class: 'text_pole', 'aria-label': '归入分组' }, [
            new Option('新建分组', 'new'), ...groupDestinations(runtime.groups()).map(group => new Option(group.name, group.id)), new Option('移出分组', 'none'),
        ]);
        const name = element('input', { class: 'text_pole', value: defaultGroupName(preferredProfile(profiles)), autocomplete: 'off', 'aria-label': '分组名称' });
        const nameField = field('分组名称', name);
        const status = element('div', { class: 'cw-progress cw-note', role: 'status' });
        const save = button('保存', async () => {
            try {
                const ids = profiles.map(profile => profile.id);
                if (target.value === 'new') await runtime.createGroup(name.value.trim(), ids);
                else await runtime.assignGroup(ids, target.value === 'none' ? null : target.value);
                onChange();
                closeEditor(root);
                notify(target.value === 'new' ? '分组已创建。' : target.value === 'none' ? '已移出分组。' : '已归入分组。');
            } catch (error) { status.textContent = error.message; }
        }, '', { textOnly: true });
        function updateSave() {
            const groupId = target.value === 'none' ? null : target.value;
            save.disabled = target.value === 'new' ? !name.value.trim()
                : profiles.every(profile => (runtime.groupFor(profile)?.id ?? null) === groupId);
        }
        target.addEventListener('change', () => { nameField.hidden = target.value !== 'new'; status.textContent = ''; updateSave(); });
        name.addEventListener('input', () => { status.textContent = ''; updateSave(); });
        save.addEventListener('cw-action-settled', updateSave);
        updateSave();
        root.append(element('h3', { text: '归入分组' }), field(`已选 ${profiles.length} 个方案`, target), nameField, status,
        element('div', { class: 'cw-footer' }, [save]));
        await dialog(root, { searchableSelects: 'select' });
    }

    async function addModel(group) {
        const memberIds = new Set(group.profileIds);
        const members = runtime.profiles().filter(profile => memberIds.has(profile.id));
        const base = preferredProfile(members);
        if (!base) throw new Error('此分组中没有可用的连接方案。');
        const root = element('div', { class: 'cw-dialog cw-editor cw-group-model-editor' });
        const baseSelect = element('select', { class: 'text_pole', 'aria-label': '基于哪个连接创建模型方案' },
            members.map(profile => new Option(profile.name, profile.id)));
        baseSelect.value = base.id;
        const model = element('input', { class: 'text_pole', autocomplete: 'off', placeholder: '搜索或填写模型 ID', 'aria-label': '模型 ID' });
        const name = element('input', { class: 'text_pole', autocomplete: 'off', placeholder: '留空时使用模型 ID', 'aria-label': '模型方案名称' });
        const status = element('div', { class: 'cw-progress cw-note', role: 'status' });
        const picker = installModelPicker(model);
        const updateSuggestions = () => {
            const currentBase = members.find(profile => profile.id === baseSelect.value);
            const source = sourceOf(currentBase);
            const suggestions = new Map();
            for (const profile of members) {
                if (sourceOf(profile) === source && profile.model && runtime.sameAddress(currentBase, profile)) {
                    suggestions.set(profile.model, { id: profile.model, label: profile.model });
                }
            }
            const selector = CUSTOM_MODEL_SOURCES[source]?.selector
                ?? (source === 'custom' ? '#model_custom_select' : source === 'azure_openai' ? '#azure_openai_model' : null);
            // A relay's fetched list belongs to its active connection, unlike static provider options.
            if (selector && (!['custom', 'azure_openai'].includes(source) || runtime.selected()?.id === currentBase.id)) {
                for (const option of document.querySelector(selector)?.options ?? []) {
                    if (option.value && !option.disabled && !option.hidden && !option.parentElement?.disabled && !option.parentElement?.hidden) {
                        suggestions.set(option.value, { id: option.value, label: option.textContent.trim(),
                            custom: option.hasAttribute('data-connection-workbench-models') });
                    }
                }
            }
            if (Object.hasOwn(CUSTOM_MODEL_SOURCES, source)) {
                for (const entry of models?.list(source) ?? []) suggestions.set(entry.id, { ...entry, custom: true });
            }
            picker.setItems([...suggestions.values()]);
        };
        baseSelect.addEventListener('change', () => {
            model.value = '';
            status.textContent = '';
            updateSuggestions();
            updateSave();
        });
        updateSuggestions();
        const modelField = field('模型', model, '新方案初始沿用所选方案的连接和密钥，保存后可独立更换。');
        const save = button('保存', async () => {
            try {
                const selectedBase = members.find(profile => profile.id === baseSelect.value);
                const created = await runtime.createModelVariant(selectedBase, { model: model.value.trim(), name: name.value.trim(), groupId: group.id });
                if (onSaved) onSaved(created); else notify('模型方案已添加。');
                collapsed.delete(group.id);
                onChange();
                closeEditor(root);
            } catch (error) { status.textContent = error.message; }
        }, '', { textOnly: true });
        const updateSave = () => { save.disabled = !model.value.trim(); };
        model.addEventListener('input', () => { status.textContent = ''; updateSave(); });
        model.addEventListener('change', updateSave);
        save.addEventListener('cw-action-settled', updateSave);
        updateSave();
        root.append(element('h3', { text: `添加模型方案 · ${group.name}` }), field('基于连接', baseSelect), modelField, field('名称（可选）', name), status,
            element('div', { class: 'cw-footer' }, [save]));
        try { await dialog(root, { searchableSelects: 'select' }); } finally { picker.cleanup(); }
    }

    const createButton = button('新建分组', () => act(() => editGroup()));
    const assignButton = button('归入分组', () => act(assignSelected), 'cw-bulk-footer-action', { textOnly: true });
    const stateGroups = () => runtime.groups().filter(group => visibleGroupIds?.has(group.id));
    const stateButton = button('全部收起', () => {
        if (actionBusy || isBusy() || getSearching() || getMulti()) return;
        const groups = stateGroups();
        const expand = groups.some(group => collapsed.has(group.id));
        for (const group of groups) { if (expand) collapsed.delete(group.id); else collapsed.add(group.id); }
        onChange();
    }, 'cw-manager-group-state');
    stateButton.setAttribute('aria-controls', 'cw-profile-manager-list');
    function update() {
        const groups = runtime.groups();
        const signature = JSON.stringify(groups.map(group => [group.id, group.name, group.parentId, group.profileIds.length]));
        if (signature !== filterSignature) {
            groupNames = new Map(groups.map(group => [group.id, group.name]));
            const value = filter.value;
            filter.replaceChildren(new Option('全部分组', ''), new Option('未分组', 'ungrouped'),
                ...groupDestinations(groups).map(group => new Option(`${group.name} (${group.count})`, group.id)));
            filter.value = groups.some(group => group.id === value) || value === 'ungrouped' ? value : '';
            filterSignature = signature;
        }
        const disabled = actionBusy || isBusy();
        filter.disabled = createButton.disabled = disabled;
        assignButton.hidden = !getMulti();
        assignButton.disabled = disabled || !selectedProfiles().length;
        const visibleGroups = stateGroups();
        const forced = getSearching() || getMulti();
        const expand = !forced && visibleGroups.some(group => collapsed.has(group.id));
        const action = expand ? '全部展开' : '全部收起';
        stateButton.hidden = !visibleGroups.length;
        stateButton.disabled = disabled || forced;
        stateButton.title = action;
        stateButton.setAttribute('aria-label', action);
        stateButton.setAttribute('aria-expanded', String(!expand));
        stateButton.querySelector('i').className = `fa-solid ${expand ? 'fa-expand' : 'fa-compress'}`;
        for (const [control, role] of headingControls) {
            if (!control.isConnected) { headingControls.delete(control); continue; }
            control.disabled = disabled || (role === 'disclosure' && getMulti()) || (role === 'group-select' && !getMulti()) || ['empty-add', 'empty-group-select'].includes(role);
        }
    }
    function renderHeading(item) {
        const { group, expanded } = item;
        const row = element('div', { class: 'cw-group-heading', 'data-cw-group-id': group?.id ?? '' });
        if (!group) { row.append(element('span', { class: 'cw-group-name', text: '未分组' }), element('small', { class: 'cw-group-count cw-note', text: String(item.count) })); return row; }
        const toggle = element('button', { type: 'button', class: 'cw-group-disclosure no-theme-sync', 'aria-label': `${expanded ? '收起' : '展开'}分组 ${group.name}`,
            'aria-expanded': String(expanded), disabled: actionBusy || isBusy() || getMulti(), onclick: () => {
                if (actionBusy || isBusy() || getMulti()) return;
                if (collapsed.has(group.id)) collapsed.delete(group.id); else collapsed.add(group.id);
                onChange();
            } }, [element('span', { class: 'cw-group-name', text: group.name }),
                element('small', { class: 'cw-group-count cw-note', text: String(item.count) }),
                element('i', { class: 'fa-solid fa-angle-right cw-group-arrow', 'aria-hidden': 'true' })]);
        const ids = groupMemberIds(group);
        const selectedIds = new Set(getSelectedIds());
        const selectGroup = element('input', { type: 'checkbox', class: 'cw-group-select', hidden: !getMulti(), disabled: actionBusy || isBusy() || !ids.length,
            checked: ids.length > 0 && ids.every(id => selectedIds.has(id)),
            'aria-label': `选择分组 ${group.name} 内的全部连接`,
            onchange: () => {
                for (const id of ids) setSelected(id, selectGroup.checked);
                onChange();
            } });
        selectGroup.indeterminate = ids.some(id => selectedIds.has(id)) && !ids.every(id => selectedIds.has(id));
        const add = button('添加模型方案', () => act(() => addModel(group)));
        if (group.parentId) row.classList.add('cw-subgroup');
        const manage = button('管理分组', () => act(() => editGroup(group)));
        add.disabled = actionBusy || isBusy() || !group.profileIds.length;
        manage.disabled = actionBusy || isBusy();
        headingControls.set(toggle, 'disclosure');
        headingControls.set(selectGroup, ids.length ? 'group-select' : 'empty-group-select');
        headingControls.set(add, group.profileIds.length ? 'add' : 'empty-add');
        headingControls.set(manage, 'manage');
        row.append(selectGroup, toggle, element('div', { class: 'cw-row-actions' }, [add, manage]));
        return row;
    }
    update();
    return { filter, createButton, assignButton, stateButton, update, renderHeading,
        matches(profile) {
            const group = runtime.groupFor(profile);
            if (filter.value === 'ungrouped') return !group;
            return !filter.value || group?.id === filter.value || group?.parentId === filter.value;
        },
        searchable(profile) {
            const group = runtime.groupFor(profile);
            return group?.parentId ? [groupNames.get(group.parentId), group.name].join(' ') : group?.name ?? '';
        },
        rows(profiles, options = {}) {
            const groups = runtime.groups();
            const ids = new Set(profiles.map(profile => profile.id));
            const included = groups.filter(group => !filter.value || group.id === filter.value || group.parentId === filter.value);
            const emptyGroupIds = included.filter(group => !group.profileIds.length).map(group => group.id);
            visibleGroupIds = new Set();
            for (const group of included) {
                if (group.profileIds.some(id => ids.has(id))) {
                    visibleGroupIds.add(group.id);
                    if (group.parentId && filter.value !== group.id) visibleGroupIds.add(group.parentId);
                }
            }
            return buildProfileGroupRows(profiles, included, { collapsed, emptyGroupIds, ...options });
        },
    };
}
