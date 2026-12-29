import { AlertTriangle, Copy, ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '../lib/api';
import { daysAgo } from '../lib/format';
import { useAppStore } from '../store/AppStore';
import { Field, SaveForm } from './ui';

const RECENT_DAYS = 14;
const EMPTY = { account_name: '', sort_code: '', account_number: '', link: '' };

const formatSortCode = (code) => code.replace(/(\d{2})(?=\d)/g, '$1-');

/** Your own bank details, in Settings. */
export const PayDetailsForm = () => {
    const { actions } = useAppStore();
    const { fetchPayDetails, notify } = actions;
    const [details, setDetails] = useState(null); // null until loaded

    useEffect(() => {
        fetchPayDetails()
            .then(d => setDetails({ ...EMPTY, ...d, sort_code: formatSortCode(d.sort_code || '') }))
            .catch(e => e.response?.status !== 401 && notify(errorMessage(e), 'error'));
    }, [fetchPayDetails, notify]);

    if (!details) return null;
    const field = (key) => ({ value: details[key] || '', onChange: e => setDetails({ ...details, [key]: e.target.value }) });
    return (
        <SaveForm button="Save payment details" saved="Payment details saved" onSave={() => actions.savePayDetails({
            account_name: details.account_name, sort_code: details.sort_code,
            account_number: details.account_number, link: details.link,
        })}>
            <Field label="Name on the account" maxLength={100} autoComplete="off" {...field('account_name')} />
            <div className="grid grid-cols-2 gap-3">
                <Field label="Sort code" inputMode="numeric" placeholder="00-00-00" maxLength={8} autoComplete="off" {...field('sort_code')} />
                <Field label="Account number" inputMode="numeric" placeholder="00000000" maxLength={8} autoComplete="off" {...field('account_number')} />
            </div>
            <Field label="Payment link" type="url" placeholder="https://" maxLength={300} hint="For example a Monzo.me or PayPal.Me link." {...field('link')} />
        </SaveForm>
    );
};

/** Where to send someone money, for a person who owes them. */
export const PayDetailsCard = ({ member }) => {
    const { actions } = useAppStore();
    const { fetchPayDetails } = actions;
    const [details, setDetails] = useState(null);

    useEffect(() => {
        let isCurrent = true;
        // Payment can still be recorded without them, so a failure just leaves this out.
        fetchPayDetails(member.id).then(d => isCurrent && setDetails(d)).catch(() => {});
        return () => { isCurrent = false; };
    }, [member.id, fetchPayDetails]);

    if (!details?.account_number && !details?.link) return null;

    const copy = async (value, label) => {
        try {
            await navigator.clipboard.writeText(value);
            actions.notify(`${label} copied`);
        } catch {
            actions.notify('Could not copy.', 'error');
        }
    };
    const age = daysAgo(details.updated_at);
    const rows = [
        ['Name', details.account_name, details.account_name],
        ['Sort code', formatSortCode(details.sort_code), details.sort_code],
        ['Account number', details.account_number, details.account_number],
    ].filter(([, value]) => value);

    return (
        <section className="rounded-2xl border border-border bg-surface p-4 space-y-2" aria-label={`How to pay ${member.name}`}>
            <h3 className="font-bold text-text">Send it to {member.name}</h3>
            {age <= RECENT_DAYS && (
                <p className="flex gap-2 text-sm font-semibold text-warn bg-warn-bg border border-warn-border rounded-xl p-3">
                    <AlertTriangle size={18} className="shrink-0" />
                    <span>Changed {age === 0 ? 'today' : age === 1 ? 'yesterday' : `${age} days ago`}. Check with {member.name} in person or by phone before you pay.</span>
                </p>
            )}
            {rows.map(([label, shown, value]) => (
                <div key={label} className="flex items-center gap-3">
                    <span className="flex-1 min-w-0">
                        <span className="block text-xs text-muted">{label}</span>
                        <span className="block font-mono font-bold text-text break-words">{shown}</span>
                    </span>
                    <button type="button" onClick={() => copy(value, label)} aria-label={`Copy ${label.toLowerCase()}`} className="p-3 rounded-full text-primary hover:bg-primary/10"><Copy size={18} /></button>
                </div>
            ))}
            {details.link && (
                <div>
                    <a href={details.link} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 rounded-xl bg-primary/10 text-primary font-bold text-sm px-4 py-3"><ExternalLink size={16} /> Open payment link</a>
                    <p className="text-xs text-muted text-center mt-1 break-all">Goes to {new URL(details.link).host}</p>
                </div>
            )}
        </section>
    );
};
