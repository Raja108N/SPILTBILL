import { allDays, monthOf, periodDays } from '../lib/days';
import { useAppStore } from '../store/AppStore';
import { Field, Switch } from './ui';

/**
 * Share a bill by how many days each person was there.
 * `period` is null, or { start, end, days } where days holds the ones changed by hand.
 */
const DayRange = ({ period, date, isExact, onChange }) => {
    const { group } = useAppStore();
    const length = period ? periodDays(period.start, period.end) : 0;
    const days = period && allDays(group.members, period);

    // New dates: count everyone's days again.
    const setDate = (key) => (e) => onChange({ ...period, [key]: e.target.value, days: {} });

    return (
        <section className="space-y-3">
            <Switch
                label="Split by days"
                hint={isExact ? 'Not available with exact amounts.' : 'For bills that cover a period, when someone was away or moved.'}
                checked={Boolean(period)}
                disabled={isExact}
                onChange={(isOn) => onChange(isOn ? { ...monthOf(date), days: {} } : null)}
            />
            {period && (
                <>
                    <div className="grid grid-cols-2 gap-3">
                        <Field label="From" type="date" required value={period.start} onChange={setDate('start')} />
                        <Field label="To" type="date" required min={period.start} value={period.end} onChange={setDate('end')} />
                    </div>
                    {length > 0 ? (
                        <ul className="rounded-xl border border-border bg-surface divide-y divide-border">
                            {group.members.map(m => (
                                <li key={m.id} className="flex items-center gap-3 px-4 py-2">
                                    <span className="font-medium truncate flex-1 text-text">{m.name}</span>
                                    <input
                                        type="number"
                                        inputMode="numeric"
                                        min="0"
                                        max={length}
                                        step="1"
                                        aria-label={`${m.name}: days there`}
                                        className="w-16 rounded-lg border border-border bg-surface text-text text-right font-mono font-bold px-2 py-2 outline-none focus:border-primary"
                                        value={period.days[m.id] ?? days[m.id]}
                                        onFocus={e => e.target.select()}
                                        onChange={e => onChange({ ...period, days: { ...period.days, [m.id]: e.target.value } })}
                                    />
                                    <span className="text-sm text-muted w-20">of {length} {length === 1 ? 'day' : 'days'}</span>
                                </li>
                            ))}
                        </ul>
                    ) : <p className="text-sm text-bad ml-1">The end date must be after the start.</p>}
                </>
            )}
        </section>
    );
};

export default DayRange;
