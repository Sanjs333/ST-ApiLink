import { sha256 } from '../compat/libraries.js';
import { element } from '../ui/common.js';
import { isGroupableProfile, normalizeAddress, profileAddress } from './groups.js';

function websiteKey(profile, proxies) {
    let address = null;
    if (profile.mode === 'tc' && !profile.exclude?.includes('api-url')) {
        address = normalizeAddress(profile['api-url']);
    } else if (isGroupableProfile(profile) && (profile['custom-connection']?.settings || !profile.exclude?.includes('api-url'))) {
        address = profileAddress(profile, proxies).address;
    }
    // Avoid copying API URLs (including any private query parameters) into the lookup table.
    return address ? 'address:' + sha256(address) : 'profile:' + profile.id;
}

export function parseWebsite(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    const text = value.trim();
    try {
        const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(text);
        const hostWithPort = /^(localhost|[\w.-]+\.[\w-]+):\d+(?:[/?#]|$)/i.test(text);
        const url = new URL(hasScheme && !hostWithPort ? text : 'https://' + text);
        if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url;
    } catch { /* Invalid or incomplete website. */ }
    return null;
}

export function createProfileWebsite({ getProfile, getProxies, getSettings, saveSettings }) {
    const keyFor = profile => websiteKey(profile, getProxies());
    const read = key => parseWebsite(getSettings().websites?.[key])?.href ?? '';

    function save(profile, url) {
        const key = keyFor(profile);
        const settings = getSettings();
        settings.websites ??= {};
        if (url) settings.websites[key] = url.href;
        else delete settings.websites[key];
        saveSettings();
        refresh();
    }

    function refresh() {
        const list = document.querySelector('#connection_profile_details_content:not(.hidden) > ul');
        if (!list) return;
        const profile = getProfile();
        const href = profile?.id ? read(keyFor(profile)) : '';
        const row = list.querySelector('.cw-profile-website');
        if (href && row?.querySelector('a')?.href === href) return;
        row?.remove();
        if (!href) return;

        const link = element('a', { href, target: '_blank', rel: 'noopener noreferrer', title: href, text: href });
        const item = element('li', { class: 'cw-profile-website' }, [element('strong', { text: '网站：' }), '\u00a0', link]);
        const address = list.querySelector('strong:is([data-i18n="Custom connection"], [data-i18n="Server URL"])');
        const anchor = address?.closest('li') ?? list.firstElementChild;
        list.insertBefore(item, anchor?.nextSibling ?? null);
    }

    const cleanup = () => document.querySelector('#connection_profile_details_content .cw-profile-website')?.remove();
    return { keyFor, read, save, refresh, cleanup };
}
