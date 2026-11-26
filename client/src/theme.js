// The whole look of the app is defined here, once: colours, fonts, corner radius
// and default styles for MUI components. Pages use theme names ('primary.main',
// 'text.secondary') instead of hex codes, so a colour change happens in one place.
import { alpha, createTheme } from '@mui/material';

// Warm, Pakistani-kitchen palette
export const COLORS = {
  terracotta: '#C2491D',   // primary: deep saffron / terracotta
  terracottaDark: '#963511',
  saffron: '#E9A23B',      // secondary: saffron gold
  green: '#2E7D4F',        // success / "open" / delivered
  cream: '#FBF6EE',        // page background
  sand: '#F3E9DA',         // tinted panels
  charcoal: '#2A2420',     // main text
  muted: '#6E6259',        // secondary text
  line: '#EADFCF',         // borders / dividers
  red: '#C62828',
};

// Chart colours, in the order series are drawn (matches the palette above)
export const CHART = [COLORS.terracotta, COLORS.green, COLORS.saffron, COLORS.charcoal, '#8D7B6C'];

const HEADING = '"Poppins", "Inter", system-ui, sans-serif';

const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: COLORS.terracotta, dark: COLORS.terracottaDark, contrastText: '#fff' },
    secondary: { main: COLORS.saffron, contrastText: COLORS.charcoal },
    success: { main: COLORS.green },
    error: { main: COLORS.red },
    background: { default: COLORS.cream, paper: '#FFFFFF' },
    text: { primary: COLORS.charcoal, secondary: COLORS.muted },
    divider: COLORS.line,
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif',
    h1: { fontFamily: HEADING, fontWeight: 700, fontSize: '2.6rem', lineHeight: 1.15 },
    h2: { fontFamily: HEADING, fontWeight: 700, fontSize: '2.1rem', lineHeight: 1.2 },
    h3: { fontFamily: HEADING, fontWeight: 700, fontSize: '1.75rem' },
    h4: { fontFamily: HEADING, fontWeight: 600, fontSize: '1.55rem' },
    h5: { fontFamily: HEADING, fontWeight: 600, fontSize: '1.25rem' },
    h6: { fontFamily: HEADING, fontWeight: 600, fontSize: '1.05rem' },
    subtitle1: { fontWeight: 500 },
    subtitle2: { fontWeight: 600 },
    button: { fontWeight: 600, textTransform: 'none', letterSpacing: 0 },
    overline: { fontWeight: 600, letterSpacing: '0.08em' },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        body: { fontFeatureSettings: '"tnum" 1', WebkitFontSmoothing: 'antialiased' },
        a: { color: COLORS.terracotta },
      },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { borderRadius: 10, paddingInline: 16 },
        sizeLarge: { paddingBlock: 11, fontSize: '1rem' },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: { backgroundImage: 'none' },
        rounded: { borderRadius: 16 },
        elevation1: { boxShadow: '0 1px 2px rgba(42,36,32,.06), 0 4px 16px rgba(42,36,32,.05)', border: `1px solid ${COLORS.line}` },
      },
    },
    MuiCard: {
      defaultProps: { elevation: 1 },
      styleOverrides: { root: { borderRadius: 16, overflow: 'hidden' } },
    },
    MuiChip: { styleOverrides: { root: { fontWeight: 500 } } },
    MuiAppBar: {
      styleOverrides: {
        root: { backgroundColor: alpha('#FFFFFF', 0.92), color: COLORS.charcoal, backdropFilter: 'blur(8px)',
                boxShadow: 'none', borderBottom: `1px solid ${COLORS.line}` },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: { root: { borderRadius: 10, backgroundColor: '#fff' } },
    },
    MuiTableCell: {
      styleOverrides: {
        head: { fontWeight: 600, color: COLORS.muted, backgroundColor: '#FDFAF5' },
        root: { borderColor: COLORS.line },
      },
    },
    MuiToggleButton: { styleOverrides: { root: { textTransform: 'none', fontWeight: 600 } } },
    MuiAlert: { styleOverrides: { root: { borderRadius: 12 } } },
    MuiTooltip: { styleOverrides: { tooltip: { backgroundColor: COLORS.charcoal, fontSize: '0.8rem' } } },
  },
});

export default theme;
