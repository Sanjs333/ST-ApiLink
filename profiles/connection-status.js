export function createConnectionStatusCheck({ connect, cancel, reset, getSignal = () => null, onError = console.warn }) {
    let active = null, stopped = false;
    function finish(check) {
        if (!check || active !== check) return;
        active = null;
        check.signal?.removeEventListener('abort', check.onAbort);
    }
    function stop(reason = 'Connection changed') {
        finish(active);
        cancel(reason);
        reset();
    }
    function start() {
        if (stopped) return;
        stop('Starting connection status check');
        const check = { signal: getSignal(), onAbort: null };
        check.onAbort = () => finish(check);
        active = check;
        check.signal?.addEventListener('abort', check.onAbort, { once: true });
        void Promise.resolve().then(() => {
            if (active === check) return connect();
        }).catch(error => {
            if (active !== check) return;
            stop('Connection status check failed');
            onError(error);
        }).finally(() => finish(check));
    }
    return { start, cancel: stop, cleanup() { stopped = true; if (active) stop('Connection status check disposed'); } };
}
