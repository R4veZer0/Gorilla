/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Segoe UI Variable"', '"Segoe UI"', 'system-ui', 'sans-serif'],
      },
      colors: {
        fluent: {
          bg: '#202020',
          mica: '#1C1C1C',
          surface: '#2B2B2B',
          surfaceHover: '#323232',
          card: '#272727',
          border: 'rgba(255, 255, 255, 0.08)',
          borderStrong: 'rgba(255, 255, 255, 0.14)',
          accent: '#60CDFF',
          accentDark: '#0078D4',
          text: '#FFFFFF',
          textSecondary: '#C5C5C5',
          textMuted: '#8D8D8D',
          success: '#6CCB5F',
          warning: '#FCE100',
          danger: '#FF99A4',
        },
      },
      boxShadow: {
        fluent: '0 4px 16px rgba(0, 0, 0, 0.32)',
        fluentLg: '0 8px 32px rgba(0, 0, 0, 0.45)',
      },
    },
  },
  plugins: [],
};
