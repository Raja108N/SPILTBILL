import { Check } from 'lucide-react';
import { money } from '../lib/format';
import { METHOD_LABELS, REST, canHaveRest, convertSplit, restShare, splitAmounts, splitStatus } from '../lib/splits';

/**
 * Choose how to split and what each person pays. Used for the group rule and for single bills.
 * `values` is { memberId: string }. Pass `total` for a bill, to show amounts in pounds,
 * and `days` if it is shared by days.
 */
const SplitEditor = ({ members, methods, method, values, onChange, total, days }) => {
    const amounts = total ? splitAmounts(total, method, values, days) : {};
    const status = splitStatus(method, values, total);
    const hasRest = canHaveRest(method);
    const rest = restShare(method, values, total);
    const setValue = (id, value) => onChange(method, { ...values, [id]: value });

    return (
        <div className="space-y-3">
            <div className="flex gap-1 p-1 rounded-2xl bg-surface border border-border" role="group" aria-label="How to split">
                {methods.map(m => (
                    <button key={m} type="button" aria-pressed={method === m} onClick={() => m !== method && onChange(m, convertSplit(method, m, values, total))} className={`flex-1 py-2 rounded-xl text-sm font-bold transition-colors ${method === m ? 'bg-primary text-on-primary' : 'text-muted hover:bg-surface-hover'}`}>
                        {METHOD_LABELS[m]}
                    </button>
                ))}
            </div>

            {hasRest && <p className="text-xs text-muted ml-1">Set one or more people, and everyone on Rest shares what&apos;s left equally.</p>}

            <div className="grid gap-2">
                {members.map(member => {
                    const value = values[member.id] ?? '0';
                    const isRest = hasRest && value === REST;
                    const isIncluded = isRest || parseFloat(value) > 0;
                    const box = `rounded-xl border flex items-center gap-3 w-full px-4 min-h-[60px] transition-colors ${isIncluded ? 'bg-primary/10 border-primary text-primary' : 'bg-surface border-border text-muted'}`;
                    const amount = total && method !== 'exact' && (
                        <span className="ml-auto font-mono font-semibold">{money(amounts[member.id] || 0)}</span>
                    );
                    if (method === 'equal') {
                        return (
                            <button key={member.id} type="button" aria-pressed={isIncluded} onClick={() => setValue(member.id, isIncluded ? '0' : '1')} className={`${box} text-left`}>
                                <span className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center ${isIncluded ? 'bg-primary text-on-primary' : 'border-2 border-border'}`}>
                                    {isIncluded && <Check size={14} strokeWidth={3} />}
                                </span>
                                <span className="font-medium truncate">{member.name}</span>
                                {amount}
                            </button>
                        );
                    }
                    return (
                        <div key={member.id} className={box}>
                            <span className="font-medium truncate">{member.name}</span>
                            {amount || <span className="ml-auto" />}
                            <span className="flex items-center gap-1 shrink-0">
                                {hasRest && (
                                    <button type="button" aria-pressed={isRest} aria-label={`${member.name} shares the rest`} onClick={() => setValue(member.id, isRest ? '0' : REST)} className={`px-3 py-2 mr-1 rounded-full text-xs font-bold border ${isRest ? 'bg-primary text-on-primary border-primary' : 'bg-surface text-muted border-border'}`}>Rest</button>
                                )}
                                {method === 'exact' && <span className="font-bold">£</span>}
                                <input
                                    type="number"
                                    inputMode="decimal"
                                    min="0"
                                    step="0.01"
                                    aria-label={`${member.name}: ${METHOD_LABELS[method]}`}
                                    className="w-20 rounded-lg border border-border bg-surface text-text placeholder:text-muted text-right font-mono font-bold px-2 py-2 outline-none focus:border-primary"
                                    value={value}
                                    placeholder={isRest ? String(rest) : '0'}
                                    onFocus={e => e.target.select()}
                                    onChange={e => setValue(member.id, e.target.value)}
                                />
                                {method === 'percent' && <span className="font-bold">%</span>}
                            </span>
                        </div>
                    );
                })}
            </div>

            {status.text && (
                <p role="status" className={`text-sm font-bold text-center ${status.ok ? 'text-good' : 'text-bad'}`}>{status.text}</p>
            )}
        </div>
    );
};

export default SplitEditor;
