import { profileKeyReference, referencingProfiles } from '../profiles/state.js';

const sameReference = (left, right) => left?.key === right?.key && left?.id === right?.id;

function nextSecretLabel(name, entries) {
    const base = name.trim();
    const labels = new Set(entries.map(entry => entry.label?.trim()));
    let label = base;
    for (let n = 2; labels.has(label); n++) label = base + ' (' + n + ')';
    return label;
}

/** Save pasted keys using the connection's name and keep the pasted value out of profile settings. */
export function createConnectionSecretDraft({ runtime, getInput, getSecrets, resolveSourceKey, readVault, refresh, write, remove,
    setInputValue = (input, value) => { input.value = value; }, onNotice = () => {} }) {
    let pendingWrite = null, pendingBinding = null, preparing = false, disposed = false;
    const context = () => JSON.stringify(runtime.keyContext());
    const pending = () => {
        const field = getInput();
        return field?.input && !field.input.disabled && field.input.value.trim() ? field : null;
    };
    const savedReference = profile => profileKeyReference(profile, resolveSourceKey);
    const references = ({ key, id }) => referencingProfiles(runtime.profiles(), key, id, resolveSourceKey);

    function describe(profile) {
        const previous = savedReference(profile);
        const pasted = Boolean(pending());
        const changed = pasted || Boolean(pendingBinding) || runtime.hasCredentialChanges();
        const replaced = changed && previous && (pasted || !sameReference(previous, runtime.currentCredential()));
        const stored = replaced && getSecrets()[previous.key]?.some(entry => entry.id === previous.id);
        return {
            changed,
            previous: stored ? previous : null,
            shared: Boolean(stored && references(previous).some(entry => entry.id !== profile.id)),
        };
    }

    async function prepare(name) {
        const field = pending();
        if (!field) return;
        if (preparing) throw new Error('密钥正在保存，请稍后再试。');
        if (disposed) throw new Error('插件已关闭，请重新打开后保存。');
        if (!name?.trim()) throw new Error('请先填写配置名称。');
        const { input, key } = field;
        const original = input.value;
        const value = original.trim();
        const initialContext = context();
        const sameContext = () => {
            const field = getInput();
            return field?.key === key && field.input === input && context() === initialContext;
        };
        const assertContext = () => {
            if (disposed || !sameContext()) throw new Error('连接已变更，请重新检查后保存。');
        };
        preparing = true;
        try {
            const vault = await readVault();
            assertContext();
            if (input.value !== original) throw new Error('密钥内容已变更，请重新保存。');
            const entries = vault[key] ?? [];
            const retry = pendingWrite?.context === initialContext && pendingWrite.key === key && pendingWrite.value === value
                && entries.some(entry => entry.id === pendingWrite.id);
            let id;
            if (retry) {
                id = pendingWrite.id;
            } else {
                id = await write(key, value, nextSecretLabel(name, entries), { activate: false });
            }
            assertContext();
            if (!id) throw new Error('新密钥未能保存，请重试。');
            pendingWrite = { key, id, value, context: initialContext };
            if (!getSecrets()[key]?.some(entry => entry.id === id)) {
                await refresh();
                assertContext();
            }
            if (input.value && input.value !== original) throw new Error('密钥内容已变更，请重新保存。');
            // Rotating a native key can trigger a connection check. Clear the submitted value first.
            setInputValue(input, '');
            if (!await runtime.bindCurrent(key, id)) throw new Error('新密钥尚未绑定，请重试。');
            assertContext();
            pendingBinding = { key, id, value, context: initialContext };
            pendingWrite = null;
        } catch (error) {
            if (!disposed && sameContext() && !input.value) setInputValue(input, original);
            throw error;
        } finally {
            preparing = false;
        }
    }

    async function removePrevious(previous, saved) {
        if (!previous || sameReference(previous, savedReference(saved))) return;
        try {
            const vault = await readVault();
            if (disposed) return;
            if (references(previous).length || runtime.isCredentialInUse(previous)) {
                onNotice('原密钥仍被其他配置或连接引用，已保留。', 'info');
            } else if (vault[previous.key]?.some(entry => entry.id === previous.id)) {
                await remove(previous.key, previous.id);
                onNotice('已删除之前引用的密钥。', 'success');
            }
        } catch {
            onNotice('配置已保存，未能确认原密钥已删除。请到密钥管理检查。', 'warning');
        }
    }

    async function removeTemporarySecret() {
        const wasPendingWrite = !pendingBinding;
        const binding = pendingBinding ?? pendingWrite;
        if (!binding) return;
        if (pendingBinding) pendingBinding = null;
        else pendingWrite = null;
        if (references(binding).length || runtime.isCredentialInUse(binding)) return;
        try { await remove(binding.key, binding.id); }
        catch (error) {
            if (wasPendingWrite) pendingWrite = binding;
            else pendingBinding = binding;
            throw error;
        }
    }

    return {
        prepare, describe, removePrevious, hasPending: () => Boolean(pending() || pendingBinding),
        async commit(profile) {
            if (!pendingBinding) return;
            if (sameReference(pendingBinding, savedReference(profile))) { pendingBinding = null; return; }
            await removeTemporarySecret();
        },
        async keepOnly(key, id) {
            if (pendingBinding && !sameReference(pendingBinding, { key, id })) await removeTemporarySecret();
        },
        async discard() {
            const field = getInput();
            if (field?.input.value) setInputValue(field.input, '');
            await removeTemporarySecret();
        },
        cleanup() { disposed = true; pendingWrite = null; pendingBinding = null; },
    };
}
