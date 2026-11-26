// One axios instance for the whole app.
// Every request automatically carries the login token (if any).
import axios from 'axios';

const api = axios.create({ baseURL: '/api' });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Readable message from an API error ({ error: '...' } body) for <Alert>s.
export function errorText(err) {
  return err?.response?.data?.error || err?.message || 'Something went wrong';
}

// Human labels for order statuses ('confirmed' is shown as "Accepted").
export const STATUS_LABEL = {
  placed: 'Placed',
  confirmed: 'Accepted',
  preparing: 'Preparing',
  ready: 'Ready',
  picked_up: 'Picked up',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export const STATUS_COLOR = {
  placed: 'default', confirmed: 'info', preparing: 'warning', ready: 'secondary',
  picked_up: 'primary', delivered: 'success', cancelled: 'error',
};

export const money = (n) => Number(n || 0).toFixed(2);

export default api;
