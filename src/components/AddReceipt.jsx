import { ArrowRight, X } from 'lucide-react';
import { useState } from 'react';
import { errorMessage, mediaUrl } from '../lib/api';
import { money, todayISO } from '../lib/format';
import { useImage } from '../lib/useImage';
import { useAppStore } from '../store/AppStore';
import { allDays, periodDays } from '../lib/days';
import { BILL_METHODS, RULE_METHODS, billDays, billValues, ruleValues, splitAmounts, splitStatus, toSplitData } from '../lib/splits';
import CategoryPicker from './CategoryPicker';
import DayRange from './DayRange';
import ImagePicker from './ImagePicker';
import SplitEditor from './SplitEditor';
import { ErrorBox } from './ui';

const AddReceipt = ({ onBack, initialData = null }) => {
    const { group, currentUser, actions } = useAppStore();
    const [step, setStep] = useState(1); // 1: Image/Total, 2: Payer/Split
    const [total, setTotal] = useState(initialData?.total || '');
    const [description, setDescription] = useState(initialData?.description || '');
    const [date, setDate] = useState(initialData?.date || todayISO());
    const photo = useImage(mediaUrl(initialData?.image));
    const { image, imageFile, isCompressing } = photo;
    const [payerId, setPayerId] = useState(initialData?.payer || currentUser.id);
    const [category, setCategory] = useState(initialData?.category ?? null);
    // An existing bill opens with its saved split, which can differ from today's group rule.
    const [split, setSplit] = useState(() => (initialData ? {
        isCustom: initialData.is_custom_split,
        method: initialData.split_method,
        values: billValues(group.members, initialData.splits),
    } : { isCustom: false }));
    const [period, setPeriod] = useState(() => (initialData?.period_start ? {
        start: initialData.period_start,
        end: initialData.period_end,
        days: billDays(initialData.splits),
    } : null));
    const [isSplitChanged, setIsSplitChanged] = useState(!initialData);
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState('');

    const isTotalValid = parseFloat(total) >= 0.01;
    // Follows the bill's date, so it only includes people who were there.
    const shown = split.isCustom || !isSplitChanged ? split : {
        isCustom: false,
        method: group.split_method,
        values: ruleValues(group.members, period ? null : date),
    };
    const days = period && allDays(group.members, period);
    const amounts = splitAmounts(total, shown.method, shown.values, days);
    const isPeriodValid = !period || (periodDays(period.start, period.end) > 0
        && Object.values(days).every(n => Number.isInteger(n) && n >= 0 && n <= periodDays(period.start, period.end)));
    const isSomeonePaying = Object.values(amounts).some(a => a > 0);
    const isSplitValid = isPeriodValid && isSomeonePaying
        && (!shown.isCustom || splitStatus(shown.method, shown.values, total).ok);

    const changeSplit = (next) => {
        setSplit(next);
        setIsSplitChanged(true);
    };
    const changePeriod = (next) => {
        setPeriod(next);
        setIsSplitChanged(true);
    };

    const save = async (request, done) => {
        setError('');
        setIsSaving(true);
        try {
            await request();
            actions.notify(done);
            onBack();
        } catch (e) {
            setError(errorMessage(e));
            setIsSaving(false);
        }
    };

    const handleSubmit = () => {
        const sentPeriod = period && { ...period, days };
        const receipt = {
            total: parseFloat(total).toFixed(2),
            payer: payerId,
            split: isSplitChanged
                ? (shown.isCustom ? toSplitData(shown.method, shown.values, sentPeriod) : { method: 'group', ...(period && { period: sentPeriod }) })
                : null,
            description: description.trim(),
            date,
            category,
            imageFile,
            removeImage: Boolean(initialData?.image) && !image,
        };
        if (initialData) save(() => actions.updateReceipt(initialData.id, receipt), 'Expense updated');
        else save(() => actions.addReceipt(receipt), 'Expense added');
    };

    if (step === 1) {
        return (
            <form onSubmit={e => { e.preventDefault(); if (isTotalValid && date) setStep(2); }} className="flex flex-col h-[100dvh] animate-fade-in p-4 md:p-6 w-full max-w-2xl mx-auto">
                <div className="flex items-center justify-between mb-6">
                    <h2 className="font-bold text-2xl text-gradient">{initialData ? 'Edit Expense' : 'New Expense'}</h2>
                    <button type="button" onClick={onBack} aria-label="Close" className="p-2 hover:bg-surface-hover rounded-full transition-colors text-muted"><X /></button>
                </div>

                <div className="flex-1 flex flex-col gap-6 overflow-y-auto no-scrollbar">
                    <ImagePicker picked={photo} alt="Receipt" />

                    {/* Total Input */}
                    <div className="flex flex-col gap-2">
                        <label htmlFor="expense-total" className="text-xs text-muted uppercase tracking-wider font-semibold ml-1">Total Amount</label>
                        <div className="relative group">
                            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-bold text-primary">£</span>
                            <input
                                id="expense-total"
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                min="0.01"
                                max="99999999"
                                required
                                placeholder="0.00"
                                className="w-full bg-surface border border-border rounded-2xl p-4 pl-10 text-4xl font-bold outline-none focus:border-primary focus:shadow-glow transition-all text-text placeholder-muted/30"
                                value={total}
                                onChange={e => setTotal(e.target.value)}
                                autoFocus
                            />
                        </div>
                    </div>

                    {/* Description Input */}
                    <div className="flex flex-col gap-2">
                        <label htmlFor="expense-description" className="text-xs text-muted uppercase tracking-wider font-semibold ml-1">Description</label>
                        <input
                            id="expense-description"
                            type="text"
                            placeholder="What is this for?"
                            maxLength={255}
                            className="input-field bg-surface border-border focus:border-primary/50"
                            value={description}
                            onChange={e => setDescription(e.target.value)}
                        />
                    </div>

                    <CategoryPicker value={category} onChange={setCategory} />

                    {/* Date Input */}
                    <div className="flex flex-col gap-2">
                        <label htmlFor="expense-date" className="text-xs text-muted uppercase tracking-wider font-semibold ml-1">When was this?</label>
                        <input
                            id="expense-date"
                            type="date"
                            className="input-field bg-surface border-border focus:border-primary/50"
                            max={todayISO()}
                            required
                            value={date}
                            onChange={e => setDate(e.target.value)}
                        />
                    </div>
                </div>

                <button
                    type="submit"
                    disabled={!isTotalValid || !date}
                    className="btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed mt-6 py-4 text-lg shadow-lg"
                >
                    Next <ArrowRight size={20} />
                </button>
            </form>
        );
    }

    return (
        <div className="flex flex-col h-[100dvh] animate-fade-in p-4 md:p-6 w-full max-w-2xl mx-auto">
            <div className="flex items-center justify-between mb-6">
                <button onClick={() => setStep(1)} className="text-muted hover:text-text transition-colors flex items-center gap-1 font-medium">
                    <ArrowRight size={16} className="rotate-180" /> Back
                </button>
                <h2 className="font-bold text-xl text-text">Split Details</h2>
                <div className="w-12"></div>
            </div>

            <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar space-y-8">
                {/* Payer Selection */}
                <section>
                    <h3 className="text-xs text-muted uppercase tracking-wider font-semibold mb-3 ml-1">Who paid?</h3>
                    <div className="flex flex-wrap gap-2">
                        {group.members.map(member => (
                            <button
                                key={member.id}
                                onClick={() => setPayerId(member.id)}
                                aria-pressed={payerId === member.id}
                                className={`px-4 py-2 rounded-full border transition-all text-sm font-semibold transform active:scale-95 ${payerId === member.id
                                    ? 'bg-primary text-on-primary border-primary shadow-glow'
                                    : 'bg-surface border-border text-muted hover:border-primary/30'
                                    }`}
                            >
                                {member.name}
                            </button>
                        ))}
                    </div>
                </section>

                {/* Split Selection */}
                <section>
                    <h3 className="text-xs text-muted uppercase tracking-wider font-semibold mb-3 ml-1">How is it split?</h3>
                    <div className="flex gap-2 mb-3">
                        {[
                            ['Group rule', false, { isCustom: false }],
                            ['Custom', true, { ...shown, isCustom: true }],
                        ].map(([label, isCustom, next]) => (
                            <button
                                key={label}
                                type="button"
                                aria-pressed={shown.isCustom === isCustom}
                                onClick={() => changeSplit(next)}
                                className={`px-4 py-2 rounded-full border text-sm font-semibold ${shown.isCustom === isCustom ? 'bg-primary text-on-primary border-primary' : 'bg-surface border-border text-muted'}`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                    {shown.isCustom ? (
                        <SplitEditor
                            members={group.members}
                            methods={period ? RULE_METHODS : BILL_METHODS}
                            method={shown.method}
                            values={shown.values}
                            days={days}
                            total={total}
                            onChange={(method, values) => changeSplit({ isCustom: true, method, values })}
                        />
                    ) : (
                        <ul className="rounded-xl border border-border bg-surface divide-y divide-border">
                            {group.members.map(member => (
                                <li key={member.id} className="flex justify-between gap-3 px-4 py-3">
                                    <span className="font-medium truncate">{member.name}</span>
                                    <span className="font-mono font-semibold">{money(amounts[member.id] || 0)}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                    {!shown.isCustom && !isSomeonePaying && <p className="text-sm text-bad mt-2 ml-1">Nobody in the group rule was there then. Choose Custom instead.</p>}
                </section>

                <DayRange period={period} date={date} isExact={shown.method === 'exact'} onChange={changePeriod} />
            </div>

            <ErrorBox>{error}</ErrorBox>
            <button
                onClick={handleSubmit}
                disabled={!isSplitValid || isSaving || isCompressing}
                className="btn-primary w-full mt-6 py-4 text-lg shadow-lg"
            >
                {isCompressing ? 'Processing image...' : isSaving ? 'Saving...' : initialData ? 'Save Changes' : 'Add Expense'}
            </button>
        </div>
    );
};

export default AddReceipt;
