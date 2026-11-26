// Brand mark (the same drawing as public/favicon.svg) + the app name.
import { Box, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import { APP_NAME } from '../brand';

export function LogoMark({ size = 34 }) {
  return (
    <Box component="svg" viewBox="0 0 64 64" sx={{ width: size, height: size, flexShrink: 0 }} aria-hidden>
      <rect width="64" height="64" rx="16" fill="#C2491D" />
      <path d="M8 44h48" stroke="#E9A23B" strokeWidth="4" strokeLinecap="round" />
      <path d="M14 40a18 18 0 0 1 36 0z" fill="#FBF6EE" />
      <circle cx="32" cy="19" r="3" fill="#FBF6EE" />
      <path d="M22 52h20" stroke="#FBF6EE" strokeWidth="3" strokeLinecap="round" opacity=".6" />
    </Box>
  );
}

export default function Logo({ to = '/', size = 34, color = 'text.primary' }) {
  return (
    <Box component={Link} to={to} aria-label={APP_NAME}
      sx={{ display: 'flex', alignItems: 'center', gap: 1.2, textDecoration: 'none', color }}>
      <LogoMark size={size} />
      <Typography component="span" sx={{ fontFamily: '"Poppins", sans-serif', fontWeight: 700, fontSize: size * 0.6, letterSpacing: '-0.01em' }}>
        {APP_NAME}
      </Typography>
    </Box>
  );
}
