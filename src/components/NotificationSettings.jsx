import { useEffect, useState } from 'react';
import { errorMessage } from '../lib/api';
import { currentSubscription, pushProblem, subscribe } from '../lib/push';
import { useAppStore } from '../store/AppStore';
import { Switch } from './ui';

const TYPES = [
    ['bills', 'New bills', 'When you share a new bill'],
    ['confirm', 'Payments to confirm', 'When someone says they paid you'],
    ['results', 'Payment results', 'When your payment is confirmed or not received'],
    ['comments', 'Comments', 'On bills you added, paid or commented on'],
];
const ALL_ON = Object.fromEntries(TYPES.map(([id]) => [id, true]));

/** Notifications for this phone only. */
const NotificationSettings = () => {
    const { actions } = useAppStore();
    const { fetchPush, notify } = actions;
    const [state, setState] = useState(null); // { problem, publicKey, switches }. switches is null when off.
    const [isBusy, setIsBusy] = useState(false);

    useEffect(() => {
        (async () => {
            const problem = await pushProblem();
            if (problem) return setState({ problem });
            const [{ public_key, subscription }, onDevice] = await Promise.all([fetchPush(), currentSubscription()]);
            return setState({ publicKey: public_key, switches: onDevice && subscription });
        })().catch(e => e.response?.status !== 401 && notify(errorMessage(e), 'error'));
    }, [fetchPush, notify]);

    if (!state) return null;
    if (state.problem) return <p className="text-sm text-muted">{state.problem}</p>;

    const run = async (action) => {
        setIsBusy(true);
        try {
            await action();
        } catch (e) {
            notify(e.isAxiosError ? errorMessage(e) : 'This device could not turn on notifications.', 'error');
        } finally {
            setIsBusy(false);
        }
    };

    const save = async (switches) => {
        const subscription = await subscribe(state.publicKey);
        if (!subscription) return notify('Notifications were not allowed.', 'error');
        await actions.savePush({ subscription: subscription.toJSON(), ...switches });
        return setState({ ...state, switches });
    };

    const turnOff = async () => {
        await actions.removePush();
        await (await currentSubscription())?.unsubscribe();
        setState({ ...state, switches: null });
    };

    return (
        <div className="space-y-4">
            <Switch label="Notifications on this device" checked={Boolean(state.switches)} disabled={isBusy} onChange={(isOn) => run(isOn ? () => save(ALL_ON) : turnOff)} />
            {state.switches && TYPES.map(([id, label, hint]) => (
                <Switch key={id} label={label} hint={hint} checked={state.switches[id]} disabled={isBusy} onChange={(isOn) => run(() => save({ ...state.switches, [id]: isOn }))} />
            ))}
        </div>
    );
};

export default NotificationSettings;
