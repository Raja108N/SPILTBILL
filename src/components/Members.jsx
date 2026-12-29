import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '../lib/api';
import { money, moveText, periodLabel } from '../lib/format';
import { useAppStore } from '../store/AppStore';
import SplitRule from './SplitRule';

const Members = ({ spent, onSelect }) => {
    const { group, currentUser, filterDate, actions } = useAppStore();
    const [name, setName] = useState('');
    const [isSaving, setIsSaving] = useState(false);

    const handleAdd = async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        setIsSaving(true);
        try {
            await actions.addMember(name.trim());
            actions.notify(`${name.trim()} added. They choose their PIN when they join.`);
            setName('');
        } catch (err) {
            actions.notify(errorMessage(err), 'error');
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <div className="py-4 space-y-4 animate-fade-in">
            <h2 className="text-2xl font-bold text-gradient">Members</h2>
            <SplitRule />
            <form onSubmit={handleAdd} className="p-4 rounded-3xl bg-surface border border-primary/20 flex gap-3 shadow-glow">
                <input
                    type="text"
                    aria-label="New member's name"
                    placeholder="Add new member..."
                    maxLength={100}
                    className="bg-transparent border-none outline-none text-text w-full placeholder-muted"
                    value={name}
                    onChange={e => setName(e.target.value)}
                />
                <button type="submit" disabled={isSaving || !name.trim()} className="bg-primary text-on-primary rounded-xl p-2 px-4 font-bold text-sm shadow-md disabled:opacity-50">Add</button>
            </form>

            <div className="space-y-3">
                {group.members.map(member => (
                    <button key={member.id} onClick={() => onSelect(member.id)} className="w-full text-left p-4 rounded-3xl bg-surface border border-border flex items-center justify-between gap-3 active:scale-98 hover:bg-surface-hover transition shadow-sm">
                        <div className="flex items-center gap-4 min-w-0">
                            <div className="w-12 h-12 shrink-0 rounded-full bg-surface-hover border border-border flex items-center justify-center text-lg font-bold text-primary">
                                {member.name.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                                <span className="block font-semibold text-lg text-text truncate">{member.name}{member.id === currentUser.id && ' (you)'}</span>
                                <span className="text-sm text-primary font-medium">Spent {spent[member.id] < 0 && '−'}{money(spent[member.id])} • {periodLabel(filterDate, 'short')}</span>
                                {moveText(member) && <span className="block text-xs text-muted">{moveText(member)}</span>}
                                {(member.is_admin || !member.has_pin) && (
                                    <span className="block text-xs text-muted">{member.is_admin ? 'Admin' : "Hasn't joined yet"}</span>
                                )}
                            </div>
                        </div>
                        <ChevronRight size={20} className="text-muted shrink-0" />
                    </button>
                ))}
            </div>
        </div>
    );
};

export default Members;
