import { Popup, POPUP_TYPE, POPUP_RESULT } from '../../../../popup.js';
import { element, showThemedPopup } from '../ui/common.js';

/** Confirm a frozen profile selection, defaulting to cleanup when unshared keys are available. */
export async function confirmProfileDeletion(targets, { removable = [], retained = [] } = {}) {
    if (!Array.isArray(targets) || !targets.length) throw new Error('请选择要删除的连接方案。');
    const root = element('div', { class: 'cw-dialog cw-delete-confirm' });
    const checkbox = element('input', {
        type: 'checkbox', checked: removable.length > 0, disabled: removable.length === 0,
        'aria-label': '同时删除未被其他方案引用的密钥',
    });
    const summary = element('span', { class: 'cw-delete-summary cw-note', role: 'status', 'aria-live': 'polite' });
    function updateSummary() {
        const deleteKeys = Boolean(checkbox.checked && removable.length);
        summary.textContent = deleteKeys
            ? `同时删除 ${removable.length} 把密钥，保留 ${retained.length} 把共用密钥。`
            : removable.length ? '已保存的密钥会保留。'
                : retained.length ? `${retained.length} 把密钥仍被其他方案引用，会保留。` : '没有可清理的存储密钥。';
        summary.classList.toggle('cw-important-note', deleteKeys);
    }
    checkbox.addEventListener('change', updateSummary);
    root.append(element('h3', { text: targets.length === 1 ? '删除连接方案' : '批量删除连接方案' }),
        element('p', { text: targets.length === 1 ? `删除「${targets[0].name ?? targets[0].id ?? ''}」？` : `删除勾选的 ${targets.length} 个方案？` }),
        element('label', { class: 'checkbox_label cw-delete-key-option' }, [
            checkbox, element('span', { text: '同时删除未被其他方案引用的密钥' }),
        ]), summary);
    updateSummary();
    const popup = new Popup(root, POPUP_TYPE.CONFIRM, '', { okButton: '删除', cancelButton: '取消', wide: false });
    popup.dlg.classList.add('cw-delete-popup');
    const result = await showThemedPopup(popup);
    return result === POPUP_RESULT.AFFIRMATIVE ? { deleteKeys: Boolean(checkbox.checked && removable.length) } : null;
}

/** Choose what to do with unsaved main-page changes; the caller owns saving and switching. */
export async function confirmUnsavedProfileSwitch({ current = null, target = null, draftName = null } = {}) {
    const root = element('div', { class: 'cw-dialog cw-editor cw-unsaved-profile-dialog' });
    const currentName = current ? current.name || '未命名方案' : draftName || '未保存连接';
    const targetName = target ? target.name || '未命名方案' : '空白连接';
    const message = element('p', { text: `「${currentName}」有尚未保存的修改。切换到「${targetName}」前，请选择如何处理。` });
    message.style.overflowWrap = 'anywhere';
    root.append(element('h3', { text: '切换前保存修改？' }), message);
    const customButtons = [
        ...(current || draftName ? [{ text: '保存', tooltip: current ? '保存原方案并切换' : '保存新方案并切换', result: POPUP_RESULT.CUSTOM1, classes: ['cw-popup-action'] }] : []),
        { text: '另存', tooltip: '另存为新方案并切换', result: POPUP_RESULT.CUSTOM2, classes: ['cw-popup-action'] },
        { text: '不保存', tooltip: '不保存修改并切换', result: POPUP_RESULT.CUSTOM3, classes: ['cw-popup-action'] },
    ];
    const popup = new Popup(root, POPUP_TYPE.CONFIRM, '', {
        okButton: false, cancelButton: '取消', customButtons,
        defaultResult: POPUP_RESULT.NEGATIVE, allowEscapeClose: true,
    });
    popup.dlg.classList.add('cw-popup', 'cw-editor-popup', 'cw-unsaved-profile-popup');
    for (const control of popup.buttonControls.children) control.setAttribute('aria-label', control.title || control.textContent.trim());
    const result = await showThemedPopup(popup);
    if (result === POPUP_RESULT.CUSTOM1 && (current || draftName)) return 'save';
    if (result === POPUP_RESULT.CUSTOM2) return 'save-as';
    if (result === POPUP_RESULT.CUSTOM3) return 'discard';
    return 'cancel';
}

export async function confirmUnsavedPresetSwitch({ current, target, profile }) {
    const root = element('div', { class: 'cw-dialog cw-editor cw-unsaved-profile-dialog' });
    const message = element('p', { text: `当前聊天补全预设「${current}」有未保存的修改。连接方案「${profile.name}」会切换到预设「${target}」。是否先保存「${current}」？` });
    message.style.overflowWrap = 'anywhere';
    root.append(element('h3', { text: '切换前保存预设？' }), message);
    const popup = new Popup(root, POPUP_TYPE.CONFIRM, '', {
        okButton: false, cancelButton: '取消', defaultResult: POPUP_RESULT.NEGATIVE, allowEscapeClose: true,
        customButtons: [
            { text: '保存并切换', result: POPUP_RESULT.CUSTOM1, classes: ['cw-popup-action'] },
            { text: '不保存并切换', result: POPUP_RESULT.CUSTOM2, classes: ['cw-popup-action'] },
        ],
    });
    popup.dlg.classList.add('cw-popup', 'cw-editor-popup', 'cw-unsaved-profile-popup');
    const result = await showThemedPopup(popup);
    if (result === POPUP_RESULT.CUSTOM1) return 'save';
    if (result === POPUP_RESULT.CUSTOM2) return 'discard';
    return 'cancel';
}

/** Cancel explicitly discards edits; Escape or dismissing the popup keeps the current connection. */
export async function confirmSecretProfileSwitch({ current, target, previous = null, shared = false }) {
    const root = element('div', { class: 'cw-dialog cw-editor cw-delete-confirm' });
    const checkbox = element('input', {
        type: 'checkbox', checked: false, disabled: !previous || shared,
    });
    const currentName = current.name || '未命名配置';
    const next = target && target.id === current.id ? '重新加载当前配置' : `切换到「${target?.name || '空白连接'}」`;
    root.append(element('h3', { text: '切换前处理临时密钥？' }),
        element('p', { text: `「${currentName}」当前使用了尚未保存的密钥。你可以更新此方案、另存为新方案，或放弃密钥修改后${next}。` }),
        element('label', { class: 'checkbox_label cw-delete-key-option' }, [checkbox, element('span', { text: '删除之前引用的密钥' })]),
        element('p', { class: 'cw-note', text: shared ? '原密钥仍被其他配置引用，会保留。'
            : previous ? '勾选后，原密钥会在配置保存成功后删除。' : '此配置没有可删除的原密钥。' }),
        element('p', { class: 'cw-note', text: `点「放弃并切换」将放弃改动并${next}。` }));
    const popup = new Popup(root, POPUP_TYPE.CONFIRM, '', {
        okButton: '更新方案', cancelButton: false, defaultResult: POPUP_RESULT.CANCELLED,
        customButtons: [
            { text: '另存为', tooltip: '把当前连接和密钥保存为新方案', result: POPUP_RESULT.CUSTOM1, classes: ['cw-popup-action'] },
            { text: '放弃并切换', tooltip: '不保存当前密钥并继续切换', result: POPUP_RESULT.CUSTOM3, appendAtEnd: true },
        ],
    });
    popup.dlg.classList.add('cw-popup', 'cw-editor-popup', 'cw-unsaved-profile-popup');
    const result = await showThemedPopup(popup);
    if (result === POPUP_RESULT.AFFIRMATIVE) return { action: 'save', deletePrevious: checkbox.checked && !checkbox.disabled };
    if (result === POPUP_RESULT.CUSTOM1) return { action: 'save-as' };
    return { action: result === POPUP_RESULT.CUSTOM3 ? 'discard' : 'cancel' };
}
