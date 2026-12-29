import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage, setAuthToken } from '../lib/api';
import { currentMonth } from '../lib/format';

const STORAGE_KEY = 'spiltbill_session';

const AppContext = createContext();

const loadSession = () => {
    try {
        const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
        // Sessions saved before logins had tokens cannot be used any more.
        if (stored?.token && stored.group && stored.memberId) return stored;
    } catch (e) {
        console.error('Failed to recover session', e);
    }
    return null;
};

const EMPTY_LEDGER = { balances: {}, debts: [], payments: [], availableMonths: [] };

export const AppProvider = ({ children }) => {
    // { token, group, memberId, pinIsGroupPin }
    const [session, setSession] = useState(() => {
        const stored = loadSession();
        setAuthToken(stored?.token);
        return stored;
    });
    const [ledger, setLedger] = useState(EMPTY_LEDGER);
    const [filterDate, setFilterDate] = useState(currentMonth);
    const [isLoading, setIsLoading] = useState(false);
    const [toast, setToast] = useState(null);
    const latestRefresh = useRef(0);

    const token = session?.token;
    const groupId = session?.group.id;

    const notify = useCallback((message, type = 'success') => setToast({ message, type }), []);

    useEffect(() => {
        if (!toast) return undefined;
        const id = setTimeout(() => setToast(null), 4000);
        return () => clearTimeout(id);
    }, [toast]);

    useEffect(() => {
        try {
            if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
            else localStorage.removeItem(STORAGE_KEY);
        } catch (e) {
            console.error('Failed to save session', e);
        }
    }, [session]);

    const endSession = useCallback(() => {
        latestRefresh.current += 1; // drop any response still on its way
        setAuthToken(null);
        setSession(null);
        setLedger(EMPTY_LEDGER);
        setFilterDate(currentMonth());
        setIsLoading(false);
    }, []);

    useEffect(() => {
        const id = api.interceptors.response.use(undefined, (e) => {
            if (e.response?.status === 401) {
                endSession();
                notify('Please log in again.', 'error');
            }
            return Promise.reject(e);
        });
        return () => api.interceptors.response.eject(id);
    }, [endSession, notify]);

    const refresh = useCallback(async () => {
        if (!token) return;
        const request = ++latestRefresh.current;
        const params = filterDate.month ? filterDate : {};
        setIsLoading(true);
        try {
            const [group, balances, debts, payments, months] = await Promise.all([
                api.get(`/groups/${groupId}/`),
                api.get(`/groups/${groupId}/balances/`, { params }),
                api.get(`/groups/${groupId}/debts/`),
                api.get('/payments/'),
                api.get(`/groups/${groupId}/available_months/`),
            ]);
            // Tapping quickly through months can bring answers back out of order.
            if (request !== latestRefresh.current) return;
            setSession(s => s && { ...s, group: group.data });
            setLedger({
                balances: balances.data, debts: debts.data, payments: payments.data, availableMonths: months.data,
            });
        } catch (e) {
            if (request === latestRefresh.current && e.response?.status !== 401) notify(errorMessage(e), 'error');
        } finally {
            if (request === latestRefresh.current) setIsLoading(false);
        }
    }, [token, groupId, filterDate, notify]);

    useEffect(() => { refresh(); }, [refresh]);

    // Coming back to the app shows payments other people have recorded since.
    useEffect(() => {
        const onVisible = () => document.visibilityState === 'visible' && refresh();
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [refresh]);

    const actions = useMemo(() => {
        const startSession = ({ data }) => {
            setAuthToken(data.token);
            setSession({
                token: data.token,
                group: data.group,
                memberId: data.member_id,
                pinIsGroupPin: Boolean(data.pin_is_group_pin),
            });
        };

        // Each of these throws on failure, so the screen that called it can show the message.
        const thenRefresh = async (request) => {
            const { data } = await request;
            await refresh();
            return data;
        };

        const receiptForm = ({ total, payer, split, description, date, category, imageFile, removeImage }) => {
            const form = new FormData();
            form.append('total', total);
            form.append('payer', payer);
            form.append('description', description);
            form.append('date', date);
            form.append('category', category ?? '');
            if (split) form.append('split_data', JSON.stringify(split)); // left out when unchanged
            if (imageFile) form.append('image', imageFile, imageFile.name || 'receipt.jpg');
            else if (removeImage) form.append('image', '');
            return form;
        };

        return {
            notify,
            refresh,
            setFilterDate,
            lookupGroups: async (q) => (await api.get('/groups/lookup/', { params: { q } })).data,
            createGroup: async (data) => startSession(await api.post('/groups/create/', data)),
            joinGroup: async (data) => startSession(await api.post('/groups/join/', data)),
            logout: async () => {
                try {
                    await api.post('/groups/logout/');
                } catch {
                    // Offline or already expired: still log out on this device.
                }
                endSession();
            },
            fetchHistory: async (params) => (await api.get(`/groups/${groupId}/history/`, { params })).data,
            updateGroup: async (data) => {
                await thenRefresh(api.patch(`/groups/${groupId}/`, data));
                if (data.pin) setSession(s => s && { ...s, pinIsGroupPin: false });
            },
            changePin: async (current_pin, new_pin) => {
                await api.post('/members/change_pin/', { current_pin, new_pin });
                setSession(s => s && { ...s, pinIsGroupPin: false });
            },
            setDates: (id, dates) => thenRefresh(api.post(`/members/${id}/dates/`, dates)),
            addMember: (name) => thenRefresh(api.post('/members/', { name })),
            removeMember: (id) => thenRefresh(api.delete(`/members/${id}/`)),
            resetPin: (id) => thenRefresh(api.post(`/members/${id}/reset_pin/`)),
            setAdmin: (id, is_admin) => thenRefresh(api.post(`/members/${id}/set_admin/`, { is_admin })),
            previewSplitRule: async (rule) => (
                await api.post(`/groups/${groupId}/split_rule/`, { ...rule, preview: true })).data,
            saveSplitRule: (rule) => thenRefresh(api.post(`/groups/${groupId}/split_rule/`, rule)),
            addReceipt: (receipt) => thenRefresh(api.post('/receipts/', receiptForm(receipt))),
            updateReceipt: (id, receipt) => thenRefresh(api.patch(`/receipts/${id}/`, receiptForm(receipt))),
            deleteReceipt: (id) => thenRefresh(api.delete(`/receipts/${id}/`)),
            addRefund: (billId, refund) => thenRefresh(api.post(`/receipts/${billId}/refund/`, refund)),
            fetchComments: async (billId) => (await api.get(`/receipts/${billId}/comments/`)).data,
            addComment: (billId, text) => thenRefresh(api.post(`/receipts/${billId}/comments/`, { text })),
            deleteComment: (id) => thenRefresh(api.delete(`/comments/${id}/`)),
            fetchActivity: async (before) => (await api.get(`/groups/${groupId}/activity/`, { params: { before } })).data,
            addCategory: (name) => thenRefresh(api.post('/categories/', { name })),
            renameCategory: (id, name) => thenRefresh(api.patch(`/categories/${id}/`, { name })),
            removeCategory: (id) => thenRefresh(api.delete(`/categories/${id}/`)),
            fetchBudgets: async () => (await api.get('/budgets/')).data,
            saveBudget: async (budget) => (await api.put('/budgets/', budget)).data,
            fetchInvite: async () => (await api.get(`/groups/${groupId}/invite/`)).data,
            createInvite: async () => (await api.post(`/groups/${groupId}/invite/`)).data,
            cancelInvite: () => api.delete(`/groups/${groupId}/invite/`),
            lookupInvite: async (inviteToken) => (await api.post('/groups/invited/', { token: inviteToken })).data,
            fetchPayDetails: async (memberId) => (
                await api.get(memberId ? `/members/${memberId}/pay_details/` : '/members/pay_details/')).data,
            savePayDetails: (details) => api.put('/members/pay_details/', details),
            fetchPush: async () => (await api.get('/push/')).data,
            savePush: (settings) => api.put('/push/', settings),
            removePush: () => api.delete('/push/'),
            clearDebts: (payer, receiver) => thenRefresh(api.post('/payments/clear/', { payer, receiver })),
            addPayment: ({ imageFile, ...details }) => {
                const form = new FormData();
                Object.entries(details).forEach(([name, value]) => form.append(name, value));
                if (imageFile) form.append('image', imageFile, imageFile.name || 'payment.jpg');
                return thenRefresh(api.post('/payments/', form));
            },
            confirmPayment: (id) => thenRefresh(api.post(`/payments/${id}/confirm/`)),
            rejectPayment: (id, reason) => thenRefresh(api.post(`/payments/${id}/reject/`, { reason })),
            undoPayment: (id) => thenRefresh(api.post(`/payments/${id}/undo/`)),
            cancelPayment: (id) => thenRefresh(api.delete(`/payments/${id}/`)),
        };
    }, [refresh, notify, endSession, groupId]);

    const value = useMemo(() => {
        const currentUser = session?.group.members.find(m => m.id === session.memberId);
        return {
            ...ledger,
            // Sessions saved by an older version do not have these yet.
            group: session && { categories: [], features: {}, ...session.group },
            currentUser,
            isAdmin: Boolean(currentUser?.is_admin),
            pinIsGroupPin: Boolean(session?.pinIsGroupPin),
            filterDate,
            isLoading,
            toast,
            actions,
        };
    }, [ledger, session, filterDate, isLoading, toast, actions]);

    return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useAppStore = () => useContext(AppContext);
