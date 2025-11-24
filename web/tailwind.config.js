/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx,js,jsx}"],
  theme: {
    extend: {
      colors: {
        "board-dark": "#7a5230",
        "board-light": "#eed9b7",
        "board-accent": "#78a55a",
        "panel-bg": "#0f1216",
        "panel-border": "#1d222c",
        "panel-raise": "#151a21",
      },
      fontFamily: {
        display: ['"Plus Jakarta Sans"', "ui-sans-serif", "system-ui"],
      },
      boxShadow: {
        panel: "0 14px 50px rgba(0,0,0,0.35)",
      },
    },
  },
  plugins: [],
};
