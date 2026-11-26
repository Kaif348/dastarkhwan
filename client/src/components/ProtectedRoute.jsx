// Role-based routing: render the page only for logged-in users with one of
// the allowed roles. Others go to /login (not logged in) or their own home page.
// (The API checks the role again; this only keeps the UI tidy.)
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth, HOME_FOR_ROLE } from '../auth';

export default function ProtectedRoute({ roles, children }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (roles && !roles.includes(user.role)) return <Navigate to={HOME_FOR_ROLE[user.role] || '/'} replace />;
  return children;
}
