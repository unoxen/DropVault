import { Card, createPolymorphicComponent, type CardProps } from '@mantine/core';
import { forwardRef, type ReactNode } from 'react';

export interface DvCardProps extends CardProps {
  interactive?: boolean;
  children: ReactNode;
}

const DvCardBase = forwardRef<HTMLDivElement, DvCardProps>(function DvCardBase(
  { interactive = false, className, children, ...rest },
  ref,
) {
  const classes = ['dv-card', interactive ? 'dv-card-interactive' : '', className ?? '']
    .filter(Boolean)
    .join(' ');

  return (
    <Card ref={ref} padding="lg" radius="md" withBorder className={classes} {...rest}>
      {children}
    </Card>
  );
});

export const DvCard = createPolymorphicComponent<'div', DvCardProps>(DvCardBase);
