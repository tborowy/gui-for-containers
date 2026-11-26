/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        docker: {
          bg: '#13171d',
          surface: '#171b22',
          card: '#1f242c',
          hover: '#282e38',
          border: '#2d3540',
          blue: {
            DEFAULT: '#0db7ed',
            hover: '#0284c7',
            dark: '#1d63ed',
          },
          text: '#e2e8f0',
          muted: '#8c9ba5',
        }
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
      }
    },
  },
  plugins: [],
}
