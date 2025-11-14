/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx,html}',
    './public/**/*.{js,ts,jsx,tsx,html}'
  ],
  theme: {
    extend: {
      colors: {
        surface: {
          base: '#F7F8FA',
          card: '#FFFFFF',
          subtle: '#EEF1F5'
        },
        border: {
          muted: '#E0E3E7'
        },
        text: {
          primary: '#1F1F1F',
          secondary: '#6B6B6B',
          tertiary: '#9297A0'
        },
        kiwi: {
          primary: '#88C06A',
          hover: '#9ACF7C',
          muted: '#E5F2DA'
        },
        accent: {
          amber: '#FFD599'
        },
        danger: '#FF6B6B'
      },
      fontFamily: {
        sans: [
          '"SF Pro Display"',
          '"SF Pro Text"',
          '"Source Sans Pro"',
          'Inter',
          'system-ui',
          'sans-serif'
        ]
      },
      boxShadow: {
        soft: '0 18px 36px rgba(15, 23, 42, 0.08)',
        'inner-card': '0 1px 2px rgba(15, 23, 42, 0.08)'
      },
      borderRadius: {
        xl: '16px',
        '2xl': '24px'
      },
      spacing: {
        18: '4.5rem'
      },
      transitionTimingFunction: {
        'gentle-out': 'cubic-bezier(0.16, 1, 0.3, 1)'
      }
    }
  },
  plugins: [],
}

