import { Box } from '@mantine/core';
import QRCode from 'qrcode';
import { useMemo } from 'react';

export interface DvQrCodeProps {
  value: string;
  size?: number;
  label?: string;
}

export function DvQrCode({ value, size = 176, label }: DvQrCodeProps) {
  const svgModel = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const quiet = 2;
    const total = count + quiet * 2;

    const commands: string[] = [];
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.modules.get(r, c)) {
          commands.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
        }
      }
    }

    return { total, pathD: commands.join('') };
  }, [value]);

  return (
    <Box
      style={{
        display: 'inline-flex',
        padding: 8,
        borderRadius: 10,
        backgroundColor: '#ffffff',
        border: '1px solid #cbd5e1',
      }}
    >
      <svg
        role="img"
        aria-label={label ?? `Receipt QR code for ${value}`}
        width={size}
        height={size}
        viewBox={`0 0 ${svgModel.total} ${svgModel.total}`}
        shapeRendering="crispEdges"
      >
        <rect width={svgModel.total} height={svgModel.total} fill="#ffffff" />
        <path d={svgModel.pathD} fill="#090d16" />
      </svg>
    </Box>
  );
}
