import { useState } from 'react';
import { useAppStore } from '../store/AppStore';
import { Field, SaveForm } from './ui';

const MoveDates = ({ member, onDone }) => {
    const { actions } = useAppStore();
    const [movedIn, setMovedIn] = useState(member.moved_in || '');
    const [movedOut, setMovedOut] = useState(member.moved_out || '');
    return (
        <SaveForm button="Save dates" saved="Dates saved" onSave={async () => {
            await actions.setDates(member.id, { moved_in: movedIn || null, moved_out: movedOut || null });
            onDone();
        }}>
            <p className="text-sm text-muted">New bills leave {member.name} out when they were not there. Bills already added do not change.</p>
            <Field label="First day (optional)" type="date" value={movedIn} onChange={e => setMovedIn(e.target.value)} />
            <Field label="Last day (optional)" type="date" min={movedIn || undefined} value={movedOut} onChange={e => setMovedOut(e.target.value)} />
        </SaveForm>
    );
};

export default MoveDates;
