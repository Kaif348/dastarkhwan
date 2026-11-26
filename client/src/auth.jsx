// Login state shared by every page (React context).
// The token and user are kept in localStorage so a page refresh stays logged in.
import { createContext, useContext, useState } from 'react';
import api from './api';

const AuthContext = createContext(null);

function readUser() {
  try { return JSON.parse(localStorage.getItem('user')); } catch { return null; }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readUser);

  function save({ token, user: u }) {
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(u));
    setUser(u);
    return u;
  }

  const value = {
    user,
    login: async (email, password) => save((await api.post('/auth/login', { email, password })).data),
    register: async (form) => save((await api.post('/auth/register', form)).data),
    logout: () => {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      setUser(null);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

// Where each role lands after login.
export const HOME_FOR_ROLE = { customer: '/restaurants', owner: '/owner', rider: '/rider', admin: '/admin' };
