import { createTheme } from "@mui/material";
import { MOTION_THEME } from "../nimbus/src/core/motion";

export const ACCENT = "linear-gradient(135deg, #8b5cff 0%, #ff4d7d 100%)";
export const ACCENT_SOLID = "#9d6bff";
export const ACCENT_DEEP = "#6f4ee0";

/**
 * From how wide a window gets the big layout (the menu on top or at the side, wide pictures). A computer's window
 * already at half of a laptop's screen; a phone or tablet held in the hand only when it's wider.
 */
const MOUSE = typeof matchMedia === "function" && matchMedia("(pointer: fine)").matches;
export const WIDE = MOUSE ? 600 : 900;
/** Big layout, little room: half of a laptop's screen. Not a TV or tablet, which can be this narrow too. */
export const TIGHT_QUERY = "(max-width: 999.95px) and (pointer: fine)";
export const TIGHT = `@media ${TIGHT_QUERY}`;

export const theme = createTheme({
  breakpoints: { values: { xs: 0, sm: MOUSE ? 480 : 600, md: WIDE, lg: 1200, xl: 1536 } },
  palette: {
    mode: "dark",
    primary: { main: ACCENT_SOLID, contrastText: "#fff" },
    secondary: { main: "#ff4d7d" },
    background: { default: "#0b0a10", paper: "#17151f" },
    text: { primary: "#f4f2fb", secondary: "rgba(244,242,251,0.66)" },
    divider: "rgba(255,255,255,0.08)",
  },
  shape: { borderRadius: 12 },
  transitions: MOTION_THEME,
  typography: {
    fontFamily: 'Inter, "SF Pro Display", Roboto, "Segoe UI", system-ui, sans-serif',
    h1: { fontWeight: 900, letterSpacing: "-0.02em" },
    h2: { fontWeight: 900, letterSpacing: "-0.02em" },
    h3: { fontWeight: 800, letterSpacing: "-0.01em" },
    h4: { fontWeight: 800 },
    h5: { fontWeight: 800 },
    h6: { fontWeight: 700 },
    button: { textTransform: "none", fontWeight: 700 },
  },
  components: {
    // When the system asks for less motion, nothing slides, zooms or fades; it just changes.
    MuiCssBaseline: {
      styleOverrides: {
        "@media (prefers-reduced-motion: reduce)": {
          "*, *::before, *::after": { animationDuration: "0.01ms !important", animationIterationCount: "1 !important", transitionDuration: "0.01ms !important", scrollBehavior: "auto !important" },
        },
      },
    },
    // A press still ripples; what's gone is the blob that kept pulsing inside whatever had the focus.
    MuiButton: {
      defaultProps: { disableFocusRipple: true },
      styleOverrides: {
        root: {
          borderRadius: 10,
          "&:focus-visible, &.Mui-focusVisible": { outline: "3px solid #fff", outlineOffset: 3 },
        },
      },
    },
    MuiIconButton: {
      defaultProps: { disableFocusRipple: true },
      styleOverrides: { root: { "&:focus-visible, &.Mui-focusVisible": { outline: "3px solid #fff", outlineOffset: 2 } } },
    },
    // (Inside the switch's own box, which cuts off what sticks out.)
    MuiSwitch: { styleOverrides: { switchBase: { "&.Mui-focusVisible": { outline: "3px solid #fff", outlineOffset: -5 } } } },
    // Labels stay on the border, never over the text: on a TV the value can arrive without the field
    // noticing (the phone remote, the TV's own keyboard, autofill), which left a floating label on top of it.
    MuiInputLabel: { defaultProps: { shrink: true } },
    MuiOutlinedInput: { defaultProps: { notched: true } },
    // Dialogs would take their widths from the breakpoints above.
    MuiDialog: { styleOverrides: { paperWidthSm: { maxWidth: 600 }, paperWidthMd: { maxWidth: 900 }, paper: { backgroundImage: "none", border: "1px solid rgba(255,255,255,0.08)" } } },
    MuiPaper: { styleOverrides: { root: { backgroundImage: "none" } } },
    // Each screen has one (hidden) h1; visible titles under it are h2, so heading levels never skip.
    MuiTypography: { defaultProps: { variantMapping: { h3: "h2", h4: "h2", h5: "h2", h6: "h2", subtitle1: "h3", subtitle2: "h3" } } },
    // Filled accent chips and buttons use a deeper purple so white text on them stays readable (4.5:1).
    MuiChip: { styleOverrides: { root: { "&:focus-visible, &.Mui-focusVisible": { outline: "2px solid #fff", outlineOffset: 2 } }, filledPrimary: { backgroundColor: ACCENT_DEEP } } },
  },
});
