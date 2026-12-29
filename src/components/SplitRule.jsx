import { useState } from 'react';
import { errorMessage } from '../lib/api';
import { RULE_METHODS, restShare, ruleValues, splitStatus, toSplitData } from '../lib/splits';
import { useAppStore } from '../store/AppStore';
import SplitEditor from './SplitEditor';

const TITLES = { equal: 'Equally', shares: 'By shares', percent: 'By percentage' };

const count = (n) => `${n} ${n === 1 ? 'bill' : 'bills'}`;

const describe = (member, method, rest) => {
    if (member.split_value === null) return `${rest}%`;
    if (!member.split_value) return 'not included';
    if (method === 'percent') return `${member.split_value}%`;
    if (method === 'shares') return `${member.split_value} ${member.split_value === 1 ? 'share' : 'shares'}`;
    return 'included';
};

const SplitRule = () => {
    const { group, isAdmin, actions } = useAppStore();
    const [draft, setDraft] = useState(null); // { method, values } while editing
    const [isSaving, setIsSaving] = useState(false);

    const rest = restShare(group.split_method, ruleValues(group.members));

    const startEditing = () => setDraft({
        method: group.split_method,
        values: ruleValues(group.members),
    });

    const handleSave = async () => {
        const rule = toSplitData(draft.method, draft.values);
        setIsSaving(true);
        try {
            const effect = await actions.previewSplitRule(rule);
            const stays = [
                effect.custom && `${count(effect.custom)} with a custom split`,
                effect.settled && `${count(effect.settled)} in settled months`,
            ].filter(Boolean);
            const question = [
                'Use this split for new bills?',
                effect.changed ? `It also changes ${count(effect.changed)} already added.` : 'No existing bills change.',
                stays.length ? `Staying as they are: ${stays.join(' and ')}.` : '',
            ].filter(Boolean).join('\n\n');
            if (!window.confirm(question)) return;
            await actions.saveSplitRule(rule);
            setDraft(null);
            actions.notify('Group split saved');
        } catch (e) {
            actions.notify(errorMessage(e), 'error');
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <section className="glass-panel p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <h3 className="font-bold text-lg text-text">How bills are split</h3>
                    <p className="text-sm text-muted">
                        {draft
                            ? 'Applies to new bills and unsettled months. Custom bills stay as they are.'
                            : TITLES[group.split_method]}
                        {!draft && rest > 0 && ', the rest shared equally'}
                    </p>
                </div>
                {isAdmin && !draft && (
                    <button onClick={startEditing} className="bg-primary/10 text-primary rounded-xl px-4 py-2 font-bold text-sm">Edit</button>
                )}
            </div>

            {draft ? (
                <>
                    <SplitEditor members={group.members} methods={RULE_METHODS} {...draft} onChange={(method, values) => setDraft({ method, values })} />
                    <div className="flex gap-3">
                        <button onClick={() => setDraft(null)} className="btn-secondary flex-1 py-3">Cancel</button>
                        <button onClick={handleSave} disabled={isSaving || !splitStatus(draft.method, draft.values).ok} className="btn-primary flex-1 py-3">{isSaving ? 'Saving...' : 'Save'}</button>
                    </div>
                </>
            ) : (
                <ul className="flex flex-wrap gap-2">
                    {group.members.map(member => (
                        <li key={member.id} className={`px-3 py-1.5 rounded-full text-sm border ${member.split_value !== 0 ? 'bg-primary/10 border-primary/20 text-primary' : 'bg-surface border-border text-muted'}`}>
                            {member.name} <strong>{describe(member, group.split_method, rest)}</strong>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
};

export default SplitRule;
