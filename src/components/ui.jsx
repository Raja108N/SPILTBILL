import { X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { errorMessage } from '../lib/api';
import { useAppStore } from '../store/AppStore';

export const Field = ({ label, hint, className = '', ...props }) => {
    const id = useId();
    return (
        <div className="space-y-1.5">
            <label htmlFor={id} className="block text-xs text-muted uppercase tracking-wider font-bold ml-1">{label}</label>
            <input id={id} className={`input-field ${className}`} {...props} />
            {hint && <p className="text-xs text-muted ml-1">{hint}</p>}
        </div>
    );
};

// New PINs are digits only. A few older PINs contain letters, so logging in allows any character.
export const PinField = ({ value, onChange, anyCharacter = false, ...props }) => (
    <Field
        type="password"
        inputMode={anyCharacter ? 'text' : 'numeric'}
        autoComplete="off"
        maxLength={4}
        placeholder="••••"
        className="text-center tracking-[1em] font-mono text-lg"
        value={value}
        onChange={e => onChange(anyCharacter ? e.target.value : e.target.value.replace(/\D/g, ''))}
        {...props}
    />
);

export const ErrorBox = ({ children }) => (children
    ? <p role="alert" className="text-bad text-sm text-center bg-danger/10 p-3 rounded-xl border border-danger/20 font-medium">{children}</p>
    : null);

/** A panel over the page: at the bottom on phones, centred on larger screens. */
export const Sheet = ({ title, onClose, children }) => {
    useEffect(() => {
        const onKey = (e) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    return createPortal(
        <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[80] bg-black/50 flex items-end sm:items-center justify-center p-4" onClick={e => { e.stopPropagation(); onClose(); }}>
            <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-bg rounded-3xl p-4 animate-fade-in" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between mb-3">
                    <h3 className="font-bold text-lg text-text">{title}</h3>
                    <button type="button" onClick={onClose} aria-label="Close" className="p-2 rounded-full text-muted hover:bg-surface-hover"><X size={20} /></button>
                </div>
                {children}
            </div>
        </div>,
        document.body
    );
};

/** A form that saves, then says so or shows why it could not. */
export const SaveForm = ({ onSave, saved, button, children }) => {
    const { actions } = useAppStore();
    const [error, setError] = useState('');
    const [isSaving, setIsSaving] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setIsSaving(true);
        try {
            await onSave();
            actions.notify(saved);
        } catch (err) {
            setError(errorMessage(err));
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-4">
            {children}
            <ErrorBox>{error}</ErrorBox>
            <button type="submit" disabled={isSaving} className="btn-primary w-full py-3">{isSaving ? 'Saving...' : button}</button>
        </form>
    );
};

/** A few choices side by side: [[value, label], ...] */
export const Tabs = ({ label, options, value, onChange }) => (
    <div className="flex gap-1 p-1 rounded-2xl bg-surface border border-border" role="group" aria-label={label}>
        {options.map(([id, text]) => (
            <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)} className={`flex-1 py-2 rounded-xl text-sm font-bold transition-colors ${value === id ? 'bg-primary text-on-primary' : 'text-muted hover:bg-surface-hover'}`}>{text}</button>
        ))}
    </div>
);

export const Switch = ({ label, hint, checked, disabled, onChange }) => (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} className="w-full flex items-center justify-between gap-4 text-left disabled:opacity-60">
        <span className="min-w-0">
            <span className="block font-semibold text-text">{label}</span>
            {hint && <span className="block text-sm text-muted">{hint}</span>}
        </span>
        <span className={`w-12 h-7 shrink-0 rounded-full p-0.5 border transition-colors ${checked ? 'bg-primary border-primary' : 'bg-surface-hover border-muted'}`}>
            <span className={`block w-5.5 h-5.5 rounded-full transition-transform ${checked ? 'translate-x-5 bg-on-primary' : 'bg-muted'}`} />
        </span>
    </button>
);
