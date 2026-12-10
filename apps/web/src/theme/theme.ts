import { createTheme, type MantineColorsTuple } from '@mantine/core';

const vault: MantineColorsTuple = [
  '#f1f5f9',
  '#cbd5e1',
  '#94a3b8',
  '#64748b',
  '#475569',
  '#334155',
  '#28354d',
  '#1a2335',
  '#111827',
  '#090d16',
];

const gold: MantineColorsTuple = [
  '#fffbeb',
  '#fef3c7',
  '#fde68a',
  '#fcd34d',
  '#fbbf24',
  '#f59e0b',
  '#d97706',
  '#b45309',
  '#92400e',
  '#78350f',
];

const cyan: MantineColorsTuple = [
  '#ecfeff',
  '#cffafe',
  '#a5f3fc',
  '#67e8f9',
  '#22d3ee',
  '#06b6d4',
  '#0891b2',
  '#0e7490',
  '#155e75',
  '#164e63',
];

export const dropVaultTheme = createTheme({
  primaryColor: 'gold',
  primaryShade: { light: 5, dark: 4 },
  colors: {
    vault,
    gold,
    cyan,
  },
  black: '#090d16',
  white: '#f8fafc',
  defaultRadius: 'md',
  radius: {
    xs: '2px',
    sm: '4px',
    md: '8px',
    lg: '12px',
    xl: '16px',
  },
  fontFamily: "'Inter', 'SF Pro Display', system-ui, -apple-system, sans-serif",
  fontFamilyMonospace:
    "'JetBrains Mono', 'SF Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  headings: {
    fontFamily: "'Inter', 'SF Pro Display', system-ui, -apple-system, sans-serif",
    fontWeight: '700',
  },
  components: {
    Button: {
      defaultProps: {
        radius: 'md',
      },
      styles: {
        root: {
          fontWeight: 600,
          letterSpacing: '0.01em',
        },
      },
    },
    Card: {
      defaultProps: {
        radius: 'md',
      },
      styles: {
        root: {
          backgroundColor: '#111827',
          borderColor: '#28354d',
        },
      },
    },
    Paper: {
      defaultProps: {
        radius: 'md',
      },
      styles: {
        root: {
          backgroundColor: '#111827',
          borderColor: '#28354d',
        },
      },
    },
    TextInput: {
      styles: {
        input: {
          backgroundColor: '#0f172a',
          borderColor: '#28354d',
          color: '#f8fafc',
        },
        label: {
          color: '#cbd5e1',
          fontWeight: 500,
        },
      },
    },
    PasswordInput: {
      styles: {
        input: {
          backgroundColor: '#0f172a',
          borderColor: '#28354d',
          color: '#f8fafc',
        },
        label: {
          color: '#cbd5e1',
          fontWeight: 500,
        },
      },
    },
    NumberInput: {
      styles: {
        input: {
          backgroundColor: '#0f172a',
          borderColor: '#28354d',
          color: '#f8fafc',
        },
        label: {
          color: '#cbd5e1',
          fontWeight: 500,
        },
      },
    },
    Select: {
      styles: {
        input: {
          backgroundColor: '#0f172a',
          borderColor: '#28354d',
          color: '#f8fafc',
        },
        dropdown: {
          backgroundColor: '#111827',
          borderColor: '#28354d',
        },
        label: {
          color: '#cbd5e1',
          fontWeight: 500,
        },
      },
    },
    MultiSelect: {
      styles: {
        input: {
          backgroundColor: '#0f172a',
          borderColor: '#28354d',
          color: '#f8fafc',
        },
        dropdown: {
          backgroundColor: '#111827',
          borderColor: '#28354d',
        },
        label: {
          color: '#cbd5e1',
          fontWeight: 500,
        },
      },
    },
    Modal: {
      styles: {
        content: {
          backgroundColor: '#111827',
          border: '1px solid #28354d',
        },
        header: {
          backgroundColor: '#111827',
          borderBottom: '1px solid #1e293b',
        },
      },
    },
    Popover: {
      styles: {
        dropdown: {
          backgroundColor: '#111827',
          borderColor: '#28354d',
          boxShadow: '0 20px 44px rgba(0, 0, 0, 0.65)',
        },
      },
    },
    Badge: {
      styles: {
        root: {
          fontWeight: 600,
          letterSpacing: '0.03em',
        },
      },
    },
  },
});
