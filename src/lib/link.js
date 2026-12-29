// Links into the app sit after the #, so invite codes never reach a server log.

/** '#bill=123' -> { to: 'bill', value: '123' }, or null if it is not one of ours. */
export const parseLink = (hash) => {
    const [, to, value = ''] = /^#(settle|bill|invite)(?:=([\w-]+))?$/.exec(hash) || [];
    if (!to || (to !== 'settle' && !value)) return null;
    return { to, value };
};

export const readLink = () => parseLink(window.location.hash);

export const clearLink = () => window.history.replaceState(null, '', window.location.pathname + window.location.search);

export const inviteUrl = (token) => `${window.location.origin}/#invite=${token}`;
