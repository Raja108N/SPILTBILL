import axios from 'axios';

export const api = axios.create({ baseURL: '/api' });

export const setAuthToken = (token) => {
    if (token) api.defaults.headers.common.Authorization = `Token ${token}`;
    else delete api.defaults.headers.common.Authorization;
};

export const errorMessage = (e) => {
    if (e.response?.data?.error) return e.response.data.error;
    if (e.response?.status === 413) return 'That image is too large.';
    if (!e.response) return 'Could not reach the server. Check your connection.';
    return 'Something went wrong. Please try again.';
};

// The backend returns absolute URLs on its own host; load them through this site's proxy.
export const mediaUrl = (url) => url?.replace(/^(?:https?:)?\/\/[^/]+/, '');
