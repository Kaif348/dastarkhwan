// One axios instance for the whole app.
// Every request automatically carries the login token (if any).
import axios from 'axios';

// The Vite proxy (vite.config.js) forwards /api to the Express API on localhost:3000.
// VITE_API_URL is only needed when the API runs on another address,
// e.g. VITE_API_URL=http://localhost:3000
const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
const api = axios.create({ baseURL: `${API_URL}/api` });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// A 401 on a request that carried a token means the saved login is no longer
// valid (tokens expire after 8 h; a new JWT_SECRET also invalidates them).
// Without this, pages stayed "logged in" but empty (e.g. Checkout's "Deliver to"
// list). Forget the old login and go to the login page, which says why and
// returns to this page afterwards. Login/register themselves are left alone.
api.interceptors.response.use(
  (resp) => resp,
  (err) => {
    const sentToken = Boolean(err.config?.headers?.Authorization);
    const isAuthCall = String(err.config?.url || '').startsWith('/auth/');
    if (err.response?.status === 401 && sentToken && !isAuthCall) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      const next = encodeURIComponent(window.location.pathname);
      window.location.assign(`/login?expired=1&next=${next}`);
    }
    return Promise.reject(err);
  }
);

// Readable message from an API error ({ error: '...' } body) for <Alert>s.
// The API's own messages (business rules, validation) are shown as they are;
// technical failures get a friendly sentence instead of "Network Error".
export function errorText(err) {
  if (err?.response?.data?.error) return err.response.data.error;
  if (!err?.response) return "We couldn't reach the server. Check your connection and try again.";
  if (err.response.status >= 500) return 'Something went wrong on our side. Please try again in a moment.';
  return err?.message || 'Something went wrong';
}

// Human labels for the order status values stored in the database.
export const STATUS_LABEL = {
  placed: 'Placed',
  accepted: 'Accepted',
  preparing: 'Preparing',
  ready: 'Ready',
  picked_up: 'Picked up',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export const STATUS_COLOR = {
  placed: 'default', accepted: 'info', preparing: 'warning', ready: 'secondary',
  picked_up: 'primary', delivered: 'success', cancelled: 'error',
};

// ---- Pakistani formats -------------------------------------------------------
// THE money formatter for the whole client. Money is whole Pakistani rupees:
// formatRs(1760) -> "Rs 1,760" (always "Rs", a space, en-PK digit grouping).
// To show a price next to a label, use <PriceRow> (components/PriceRow.jsx).
export const formatRs = (n) => `Rs ${Math.round(Number(n || 0)).toLocaleString('en-PK')}`;

// Chart-axis ticks only, where there is no room for full amounts: "Rs 12k" /
// "Rs 1.2M". Tooltips on the same charts use formatRs.
export function moneyShort(n) {
  const v = Number(n || 0);
  if (v >= 1e6) return `Rs ${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `Rs ${Math.round(v / 1e3)}k`;
  return `Rs ${Math.round(v)}`;
}

// Dates come from the API as 'YYYY-MM-DD HH:MM:SS' in Pakistan time (PKT).
// Show them day-first, as in Pakistan: '2026-11-24 13:05:00' -> '24 Nov 2026, 13:05'.
// Plain string slicing, so the viewer's own time zone can never shift them.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function dateOnly(s) {
  if (!s) return '';
  const [y, m, d] = String(s).slice(0, 10).split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}
export const dateTime = (s) => (s ? `${dateOnly(s)}, ${String(s).slice(11, 16)}` : '');
export const dayMonth = (s) => dateOnly(s).split(' ').slice(0, 2).join(' ');   // '24 Nov' (chart axes)

// "Now" in Pakistan time, in the API's format, for comparing with API dates.
// PKT = UTC + 5 hours all year (Pakistan has no daylight saving).
export const nowPkt = () => new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');

export default api;
