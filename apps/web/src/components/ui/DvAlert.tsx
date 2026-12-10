import { Alert, Stack, Text } from '@mantine/core';
import { AlertCircle, CheckCircle2, Info, AlertTriangle } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError } from '../../api/client.js';

export type DvAlertTone = 'error' | 'warning' | 'info' | 'success';

export interface DvAlertProps {
  tone?: DvAlertTone;
  title?: string;
  error?: unknown;
  children?: ReactNode;
}

export function DvAlert({ tone = 'error', title, error, children }: DvAlertProps) {
  const apiError = error instanceof ApiError ? error : null;
  const fallbackMessage = !apiError && error instanceof Error ? error.message : undefined;

  const colorMap: Record<DvAlertTone, string> = {
    error: 'red',
    warning: 'orange',
    info: 'cyan',
    success: 'teal',
  };

  const iconMap: Record<DvAlertTone, ReactNode> = {
    error: <AlertCircle size={18} />,
    warning: <AlertTriangle size={18} />,
    info: <Info size={18} />,
    success: <CheckCircle2 size={18} />,
  };

  const resolvedTitle =
    title ?? (apiError ? apiError.code : tone === 'error' ? 'Error' : undefined);

  return (
    <Alert
      color={colorMap[tone]}
      variant="light"
      title={resolvedTitle}
      icon={iconMap[tone]}
      radius="md"
    >
      <Stack gap={4}>
        {children ?? (apiError ? <Text size="sm">{apiError.message}</Text> : null)}
        {!children && !apiError && fallbackMessage ? (
          <Text size="sm">{fallbackMessage}</Text>
        ) : null}
        {apiError?.requestId ? (
          <Text size="xs" c="dimmed" className="dv-mono">
            Request ID: {apiError.requestId}
          </Text>
        ) : null}
      </Stack>
    </Alert>
  );
}
