/** Keep the native empty value for drafts without offering it as a menu choice. */
export function createProfilePlaceholder({ root = document, getDraftName }) {
    let placeholder = null;
    let original = null;
    function cleanup() {
        if (!placeholder) return;
        if (placeholder.text !== original.text) placeholder.text = original.text;
        placeholder.hidden = original.hidden;
        placeholder.disabled = original.disabled;
        placeholder = original = null;
    }
    function sync() {
        const option = root.querySelector('#connection_profiles option[value=""]');
        if (option !== placeholder) {
            cleanup();
            if (option) {
                placeholder = option;
                original = { text: option.text, hidden: option.hidden, disabled: option.disabled };
            }
        }
        if (!option) return;
        const name = getDraftName();
        const label = name ? name + '（未保存）' : '选择连接方案';
        if (option.text !== label) option.text = label;
        if (!option.hidden) option.hidden = true;
        if (!option.disabled) option.disabled = true;
    }
    return { sync, cleanup };
}

/** Route user selections through the same runtime as the profile manager and reload button. */
export function createProfileSelectionHandler({ runtime, isDispatching, isPending, setPending, onError }) {
    return event => {
        // Older hosts dispatch their own change event while executing /profile.
        // Picker clicks are synthetic too, but remain user actions even during a command.
        if (isDispatching() && !event.isTrusted && !event.detail?.connectionWorkbenchUserSelection) return;
        const stop = () => { event.preventDefault(); event.stopImmediatePropagation(); };
        const restore = () => { event.target.value = runtime.selected()?.id ?? ''; };
        if (isPending() || runtime.isSwitching()) { stop(); restore(); return; }
        stop();
        const id = event.target.value;
        if (id === (runtime.selected()?.id ?? '')) return;
        if (!id) { restore(); return; }
        const profile = runtime.profiles().find(entry => entry.id === id);
        restore();
        try {
            if (!profile) throw new Error('此连接方案已不存在，请重新选择。');
            runtime.validate(profile);
        } catch (error) { onError(error); return; }
        setPending(true);
        void (async () => {
            try { await runtime.select(profile); }
            catch (error) { onError(error); }
            finally { setPending(false); }
        })();
    };
}
