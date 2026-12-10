import type { TestContext } from 'vitest';

export interface ProofStockNumbers {
  total: number;
  available: number;
  reserved: number;
  sold: number;
}

export interface ProofKpiMeta {
  id: string; // '1' | '2a' | '2b' | '3' | '4'
  kpi: string;
  expected: string;
  actual: string;
  stock: ProofStockNumbers | null;
  detail: string;
}

declare module 'vitest' {
  interface TaskMeta {
    proof?: ProofKpiMeta;
  }
}

export function setProofMeta(ctx: TestContext, meta: ProofKpiMeta): void {
  ctx.task.meta.proof = meta;
}
