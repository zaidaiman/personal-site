export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      // The values live in src/styles/main.css, so utilities and custom CSS agree.
      colors: {
        page: 'var(--page)',
        panel: 'var(--panel)',
        accent: 'var(--accent)',
        ink: 'var(--ink)',
        steel: 'var(--steel)',
        alert: 'var(--alert)',
      },
      fontFamily: {
        sans: ['National Park Variable', 'Trebuchet MS', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
