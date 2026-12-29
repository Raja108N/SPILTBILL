import { Copy, Link as LinkIcon, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { encode } from 'uqr';
import { errorMessage } from '../lib/api';
import { shortDate, toISODate } from '../lib/format';
import { inviteUrl } from '../lib/link';
import { useAppStore } from '../store/AppStore';

const QrCode = ({ text }) => {
    const { data, size } = encode(text, { border: 3 });
    const path = data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ''))).join('');
    // Always dark on white: many scanners cannot read it the other way round.
    return (
        <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code for the invite link" shapeRendering="crispEdges" className="w-56 max-w-full mx-auto rounded-2xl border border-border">
            <rect width={size} height={size} fill="#fff" />
            <path d={path} fill="#111827" />
        </svg>
    );
};

const InviteLink = () => {
    const { group, actions } = useAppStore();
    const { fetchInvite, notify } = actions;
    const [invite, setInvite] = useState(null); // { expires_at, token? }. The link is only known when made.

    useEffect(() => {
        fetchInvite().then(setInvite).catch(e => e.response?.status !== 401 && notify(errorMessage(e), 'error'));
    }, [fetchInvite, notify]);

    if (!invite) return null;
    const url = invite.token && inviteUrl(invite.token);
    const isActive = Boolean(invite.expires_at);

    const run = async (request, done) => {
        try {
            setInvite(await request());
            notify(done);
        } catch (e) {
            notify(errorMessage(e), 'error');
        }
    };
    const create = () => {
        if (!isActive || window.confirm('Make a new link? The old one stops working.')) run(actions.createInvite, 'Invite link made');
    };
    const cancel = () => {
        if (window.confirm('Cancel this link? Nobody will be able to join with it.')) {
            run(async () => { await actions.cancelInvite(); return { expires_at: null }; }, 'Invite link cancelled');
        }
    };
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            notify('Link copied');
        } catch {
            notify('Could not copy. Press and hold the link instead.', 'error');
        }
    };
    // Closing the share sheet also lands in catch, so nothing is shown.
    const share = () => navigator.share({ title: 'SplitBill', text: `Join "${group.name}" on SplitBill`, url }).catch(() => {});

    return (
        <div className="space-y-3">
            {url && (
                <>
                    <QrCode text={url} />
                    <p className="font-mono text-xs text-text break-all text-center select-all">{url}</p>
                    <div className="flex gap-2 text-sm font-bold">
                        <button onClick={copy} className="flex-1 rounded-xl bg-primary/10 text-primary px-4 py-3 flex items-center justify-center gap-2"><Copy size={16} /> Copy</button>
                        {navigator.share && <button onClick={share} className="flex-1 rounded-xl bg-primary/10 text-primary px-4 py-3 flex items-center justify-center gap-2"><Share2 size={16} /> Share</button>}
                    </div>
                </>
            )}
            {isActive && (
                <p className="text-sm text-muted text-center">
                    {url ? 'Works' : 'An invite link works'} until {shortDate(toISODate(new Date(invite.expires_at)))}.
                    {!url && ' For safety it is only shown when you make it.'}
                </p>
            )}
            <div className="flex gap-2 text-sm font-bold">
                {isActive && <button onClick={cancel} className="flex-1 rounded-xl border border-border text-bad px-4 py-3">Cancel link</button>}
                <button onClick={create} className={`flex-1 rounded-xl px-4 py-3 flex items-center justify-center gap-2 ${isActive ? 'border border-border text-text' : 'bg-primary text-on-primary'}`}><LinkIcon size={16} /> {isActive ? 'New link' : 'Create invite link'}</button>
            </div>
        </div>
    );
};

export default InviteLink;
