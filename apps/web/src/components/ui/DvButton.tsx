import { Button, createPolymorphicComponent, type ButtonProps } from '@mantine/core';
import { forwardRef, type ReactNode } from 'react';

export type DvButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface DvButtonProps extends Omit<ButtonProps, 'variant' | 'color'> {
  dvVariant?: DvButtonVariant;
  children: ReactNode;
}

const DvButtonBase = forwardRef<HTMLButtonElement, DvButtonProps>(function DvButtonBase(
  { dvVariant = 'primary', children, styles, ...rest },
  ref,
) {
  const mapped: Pick<ButtonProps, 'variant' | 'color'> =
    dvVariant === 'primary'
      ? { variant: 'filled', color: 'gold' }
      : dvVariant === 'secondary'
        ? { variant: 'outline', color: 'gold' }
        : dvVariant === 'danger'
          ? { variant: 'filled', color: 'red' }
          : { variant: 'subtle', color: 'gray' };

  const defaultStyles =
    dvVariant === 'primary' ? { label: { color: '#090d16', fontWeight: 700 } } : undefined;

  return (
    <Button
      ref={ref}
      variant={mapped.variant}
      color={mapped.color}
      styles={styles ?? defaultStyles}
      {...rest}
    >
      {children}
    </Button>
  );
});

export const DvButton = createPolymorphicComponent<'button', DvButtonProps>(DvButtonBase);
