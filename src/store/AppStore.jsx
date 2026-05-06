import axios from 'axios';
import { createContext, useContext, useReducer } from 'react';

const API_URL = '/api';

const AppContext = createContext();

const initialState = {
    profiles: [],
    currentProfile: null,
    currentMemberId: null, // Track which member is logged in
    is_admin: false,
    balances: {},
    settlements: [],
    availableMonths: [],
    historyReceipts: [],
    filterDate: {
        month: new Date().getMonth() + 1,
        year: new Date().getFullYear()
    },
    isLoading: false,
    error: null
};

const reducer = (state, action) => {
    switch (action.type) {
        case 'SET_LOADING':
            return { ...state, isLoading: action.payload };
        case 'SET_ERROR':
            return { ...state, error: action.payload, isLoading: false };
        case 'SET_PROFILE':
            return {
                ...state,
                currentProfile: action.payload.group,
                currentMemberId: action.payload.member_id || state.currentMemberId,
                is_admin: action.payload.is_admin !== undefined ? action.payload.is_admin : state.is_admin,
                isLoading: false,
                error: null
            };
        case 'SET_SETTLEMENTS':
            return {
                ...state,
                settlements: action.payload,
                isLoading: false
            };
        case 'SET_BALANCES':
            return {
                ...state,
                balances: action.payload,
                isLoading: false
            };
        case 'SET_FILTER_DATE':
            return {
                ...state,
                filterDate: action.payload
            };
        case 'SET_AVAILABLE_MONTHS':
            return {
                ...state,
                availableMonths: action.payload
            };
        case 'SET_HISTORY':
            return {
                ...state,
                historyReceipts: action.payload
            };
        case 'LOGOUT':
            return { ...state, currentProfile: null, currentMemberId: null, is_admin: false };
        default:
            return state;
    }
};

export const AppProvider = ({ children }) => {
    const [state, dispatch] = useReducer(reducer, initialState, (initial) => {
        try {
            const stored = localStorage.getItem('spiltbill_session');
            if (stored) {
                const parsed = JSON.parse(stored);
                return {
                    ...initial,
                    currentProfile: parsed.currentProfile,
                    currentMemberId: parsed.currentMemberId,
                    is_admin: parsed.is_admin || false
                    // Filter date resets to current month on reload, which is fine
                };
            }
        } catch (e) {
            console.error("Failed to recover session", e);
        }
        return initial;
    });

    const saveSession = (group, member_id, is_admin) => {
        localStorage.setItem('spiltbill_session', JSON.stringify({
            currentProfile: group,
            currentMemberId: member_id,
            is_admin: is_admin
        }));
    };

    const createProfile = async (name, pin, creatorName, postcode) => {
        dispatch({ type: 'SET_LOADING', payload: true });
        try {
            const res = await axios.post(`${API_URL}/groups/`, { 
                name, 
                pin, 
                creator_name: creatorName,
                postcode: postcode || ''
            });
            const data = {
                group: res.data,
                member_id: res.data.members.find(m => m.name === creatorName)?.id,
                is_admin: true
            };
            dispatch({ type: 'SET_PROFILE', payload: data });
            saveSession(data.group, data.member_id, data.is_admin);
            return res.data;
        } catch (e) {
            dispatch({ type: 'SET_ERROR', payload: e.response?.data?.error || "Failed to create group" });
            throw e;
        }
    };

    const lookupByPostcode = async (postcode) => {
        try {
            const res = await axios.get(`${API_URL}/groups/by-postcode/`, { params: { postcode } });
            return res.data;
        } catch (e) {
            console.error("Failed to lookup by postcode", e);
            throw e;
        }
    };

    const joinGroup = async (publicId, name, pin) => {
        dispatch({ type: 'SET_LOADING', payload: true });
        try {
            const res = await axios.post(`${API_URL}/groups/join/${publicId}/`, { name, pin });
            const data = {
                group: res.data.group,
                member_id: res.data.member_id,
                is_admin: res.data.is_admin
            };
            dispatch({ type: 'SET_PROFILE', payload: data });
            saveSession(data.group, data.member_id, data.is_admin);
            return res.data;
        } catch (e) {
            dispatch({ type: 'SET_ERROR', payload: e.response?.data?.error || "Failed to join group" });
            throw e;
        }
    };

    const refreshProfile = async () => {
        if (!state.currentProfile) return;
        try {
            const res = await axios.get(`${API_URL}/groups/${state.currentProfile.id}/`);
            dispatch({ 
                type: 'SET_PROFILE', 
                payload: { 
                    group: res.data,
                    member_id: state.currentMemberId,
                    is_admin: state.is_admin
                } 
            });
            saveSession(res.data, state.currentMemberId, state.is_admin);
            fetchAvailableMonths();
        } catch (e) {
            console.error("Failed to refresh profile", e);
        }
    };

    const getGroupDetails = async (publicId) => {
        try {
            const res = await axios.get(`${API_URL}/groups/public/${publicId}/`);
            return res.data;
        } catch (e) {
            console.error("Failed to get group details", e);
            throw e;
        }
    };

    const updateGroupId = async (newPublicId) => {
        if (!state.currentProfile) return;
        try {
            const res = await axios.patch(`${API_URL}/groups/${state.currentProfile.id}/update_public_id/`, {
                member_id: state.currentMemberId,
                public_id: newPublicId
            });
            await refreshProfile();
            return res.data;
        } catch (e) {
            dispatch({ type: 'SET_ERROR', payload: e.response?.data?.error || "Failed to update group ID" });
            throw e;
        }
    };

    const addMember = async (name, pin, isAdmin = false) => {
        if (!state.currentProfile) return;
        try {
            await axios.post(`${API_URL}/members/`, {
                group: state.currentProfile.id,
                name,
                pin,
                is_admin: isAdmin
            });
            await refreshProfile();
        } catch (e) {
            console.error("Failed to add member", e);
            throw e;
        }
    };

    const addReceipt = async (total, payer, splits, image, description, date) => {
        if (!state.currentProfile) return;
        try {
            const formData = new FormData();
            formData.append('group', state.currentProfile.id);
            formData.append('payer', payer);
            formData.append('total', total);
            if (description) formData.append('description', description);
            if (date) formData.append('date', date);
            if (image) formData.append('image', image);
            
            // First create the receipt
            const res = await axios.post(`${API_URL}/receipts/`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });

            // Then create splits
            if (splits && splits.length > 0) {
                const splitPromises = splits.map(split => 
                    axios.post(`${API_URL}/receipts/${res.data.id}/splits/`, {
                        member: split.member || split,
                        weight: split.weight || 1.0
                    })
                );
                await Promise.all(splitPromises);
            }

            await fetchBalances();
            await fetchSettlements();
            await fetchAvailableMonths();
            return res.data;
        } catch (e) {
            console.error("Failed to add receipt", e);
            throw e;
        }
    };

    const updateReceipt = async (id, total, payer, splits, image, description, date) => {
        try {
            const formData = new FormData();
            formData.append('payer', payer);
            formData.append('total', total);
            if (description !== undefined) formData.append('description', description);
            if (date) formData.append('date', date);
            // Handling image update might require clearing or new file
            // But we will stick to basic patch for now
            
            await axios.patch(`${API_URL}/receipts/${id}/`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            await fetchBalances();
            await fetchSettlements();
            await fetchAvailableMonths();
        } catch (e) {
            console.error("Failed to update receipt", e);
            throw e;
        }
    };

    const deleteReceipt = async (id) => {
        try {
            await axios.delete(`${API_URL}/receipts/${id}/`);
            await fetchBalances();
            await fetchSettlements();
            await fetchAvailableMonths();
        } catch (e) {
            console.error("Failed to delete receipt", e);
            throw e;
        }
    };


    const setFilterDate = (month, year) => {
        dispatch({ type: 'SET_FILTER_DATE', payload: { month, year } });
        // Fetch with new values immediately since state won't be updated in this closure yet
        fetchBalances(month, year);
        fetchSettlements(month, year);
    };

    const fetchSettlements = async (month, year) => {
        if (!state.currentProfile) return;
        try {
            const params = {};
            const m = month !== undefined ? month : state.filterDate.month;
            const y = year !== undefined ? year : state.filterDate.year;

            if (m) params.month = m;
            if (y) params.year = y;

            const res = await axios.get(`${API_URL}/groups/${state.currentProfile.id}/settlements/`, { params });
            dispatch({ type: 'SET_SETTLEMENTS', payload: res.data });
        } catch (e) {
            console.error("Failed to fetch settlements", e);
        }
    };

    const fetchBalances = async (month, year) => {
        if (!state.currentProfile) return;
        try {
            const params = {};
            const m = month !== undefined ? month : state.filterDate.month;
            const y = year !== undefined ? year : state.filterDate.year;

            if (m) params.month = m;
            if (y) params.year = y;

            const res = await axios.get(`${API_URL}/groups/${state.currentProfile.id}/balances/`, { params });
            dispatch({ type: 'SET_BALANCES', payload: res.data });
        } catch (e) {
            console.error("Failed to fetch balances", e);
        }
    };

    const fetchAvailableMonths = async () => {
        if (!state.currentProfile) return;
        try {
            const res = await axios.get(`${API_URL}/groups/${state.currentProfile.id}/available_months/`);
            dispatch({ type: 'SET_AVAILABLE_MONTHS', payload: res.data });
        } catch (e) {
            console.error("Failed to fetch available months", e);
        }
    };

    const fetchHistory = async (month, year, sort = '-date', search = '') => {
        if (!state.currentProfile) return;
        try {
            const params = { sort };
            if (month) params.month = month;
            if (year) params.year = year;
            if (search) params.search = search;

            const res = await axios.get(`${API_URL}/groups/${state.currentProfile.id}/history/`, { params });
            dispatch({ type: 'SET_HISTORY', payload: res.data });
        } catch (e) {
            console.error("Failed to fetch history", e);
        }
    };

    return (
        <AppContext.Provider value={{
            state,
            dispatch,
            currentProfile: state.currentProfile,
            currentMemberId: state.currentMemberId,
            actions: {
                createProfile,
                joinGroup,
                addMember,
                addReceipt,
                updateReceipt,
                deleteReceipt,
                refreshProfile,
                getGroupDetails,
                updateGroupId,
                lookupByPostcode,
                fetchSettlements,
                fetchBalances,
                fetchAvailableMonths,
                fetchHistory,
                setFilterDate,
                logout: () => dispatch({ type: 'LOGOUT' })
            }
        }}>
            {children}
        </AppContext.Provider>
    );
};

export const useAppStore = () => useContext(AppContext);
