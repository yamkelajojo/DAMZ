/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ["class"],
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
    "./packages/ui/src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["-apple-system", "BlinkMacSystemFont", "Segoe UI", "Helvetica", "Arial", "sans-serif"],
        mono: ["SF Mono", "Fira Mono", "Consolas", "monospace"],
      },
      colors: {
        background: "var(--gray-50)",
        surface: "var(--gray-100)",
        border: "var(--gray-200)",
        fg: "var(--gray-900)",
        "fg-secondary": "var(--gray-600)",
        muted: "var(--gray-500)",
      },
    },
  },
  plugins: [],
}