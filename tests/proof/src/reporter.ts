import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { HealthResponse } from '@dropvault/shared';
import type { Reporter, SerializedError, TestModule, TestRunEndReason } from 'vitest/node';
import { loadProofEnv } from './env.js';
import type { ProofStockNumbers } from './report-meta.js';

interface ProofReportRow {
  id: string;
  kpi: string;
  test: string;
  pass: boolean;
  expected: string;
  actual: string;
  stock: ProofStockNumbers | null;
  detail: string;
  error: string | null;
}

interface ProofReportDocument {
  runId: string;
  finishedAt: string;
  passed: boolean;
  repeat: number;
  clockOffsetMsAfter: number | null;
  results: ProofReportRow[];
}

function formatStock(stock: ProofStockNumbers | null): string {
  if (!stock) return 'n/a';
  return `${stock.total} / ${stock.available} / ${stock.reserved} / ${stock.sold}`;
}

async function fetchClockOffsetAfter(apiUrl: string): Promise<number | null> {
  try {
    const res = await fetch(`${apiUrl.replace(/\/+$/, '')}/api/health`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as unknown;
    const parsed = HealthResponse.safeParse(body);
    return parsed.success ? parsed.data.clockOffsetMs : null;
  } catch {
    return null;
  }
}

export class ProofReporter implements Reporter {
  private readonly runId = randomBytes(3).toString('hex');

  async onTestRunEnd(
    testModules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>,
    _reason: TestRunEndReason,
  ): Promise<void> {
    const env = loadProofEnv();
    const rows: ProofReportRow[] = [];

    for (const mod of testModules) {
      for (const testCase of mod.children.allTests()) {
        const meta = testCase.meta().proof;
        if (!meta) continue;

        const result = testCase.result();
        const pass = result.state === 'passed';
        const error =
          result.state === 'failed' ? (result.errors?.[0]?.message ?? 'Test failed') : null;

        rows.push({
          id: meta.id,
          kpi: meta.kpi,
          test: testCase.fullName,
          pass,
          expected: meta.expected,
          actual: meta.actual,
          stock: meta.stock,
          detail: meta.detail,
          error,
        });
      }
    }

    const clockOffsetMsAfter = await fetchClockOffsetAfter(env.API_URL);
    const allModulesOk = testModules.every((m) => m.ok());
    const overallPass =
      unhandledErrors.length === 0 && rows.length > 0 && rows.every((r) => r.pass) && allModulesOk;

    const report: ProofReportDocument = {
      runId: this.runId,
      finishedAt: new Date().toISOString(),
      passed: overallPass,
      repeat: env.PROOF_REPEAT,
      clockOffsetMsAfter,
      results: rows,
    };

    const reportPath = env.PROOF_REPORT_PATH ?? path.resolve(process.cwd(), 'proof-report.json');
    mkdirSync(path.dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

    const clockStr = clockOffsetMsAfter === null ? 'unknown' : String(clockOffsetMsAfter);
    const lines: string[] = [
      '',
      `DropVault proof report  run=${this.runId}  clockOffsetMs(after)=${clockStr}`,
      `${'#'.padEnd(4)}${'KPI'.padEnd(26)}${'Result'.padEnd(8)}${'Stock total/avail/res/sold'.padEnd(28)}Detail`,
    ];

    for (const row of rows) {
      const resultLabel = row.pass ? 'PASS' : 'FAIL';
      lines.push(
        `${row.id.padEnd(4)}${row.kpi.padEnd(26)}${resultLabel.padEnd(8)}${formatStock(row.stock).padEnd(28)}${row.detail}`,
      );
    }

    const failedRows = rows.filter((r) => !r.pass);
    if (failedRows.length > 0) {
      lines.push('');
      lines.push('Failures:');
      for (const row of failedRows) {
        lines.push(
          `  [${row.id}] ${row.kpi}: FAIL (stock=${formatStock(row.stock)}) — ${row.error ?? 'Unknown error'}`,
        );
      }
    }

    if (unhandledErrors.length > 0) {
      lines.push('');
      lines.push('Unhandled errors:');
      for (const err of unhandledErrors) {
        lines.push(`  ${err.message ?? String(err)}`);
      }
    }

    lines.push('');
    process.stdout.write(lines.join('\n'));
  }
}
