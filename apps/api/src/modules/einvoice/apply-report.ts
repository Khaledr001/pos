import { schema, sql, type Transaction } from "@devsfleet/db";
import type { EinvoiceIssue, EinvoiceStatus } from "@devsfleet/shared-types";
import { transitionForCallback } from "./delivery-policy.js";
import { recordEvent, summary } from "./events.js";
import type { AspCallback } from "./providers/asp-provider.js";

/**
 * Applies what a provider said about a document it accepted, whether it called
 * us back or we asked it (polling). Returns whether anything changed.
 */
export async function applyProviderReport(
  tx: Transaction,
  input: {
    tenantId: string;
    doc: { id: string; status: EinvoiceStatus; submittedAt: Date | null };
    report: AspCallback;
    /** Extra fields once the status settles, e.g. the next poll time. */
    alsoSet?: Partial<typeof schema.einvoiceDocuments.$inferInsert>;
    detail?: Record<string, unknown>;
  },
): Promise<boolean> {
  const { tenantId, doc, report } = input;
  const next = transitionForCallback(doc.status, report.status);
  if (!next) return false;

  const table = schema.einvoiceDocuments;
  const issues: EinvoiceIssue[] = report.errors.map((e) => ({ code: String(e.code ?? "PROVIDER_ERROR").slice(0, 60), message: String(e.message ?? "The network reported a problem.").slice(0, 500), severity: "error" }));
  const now = new Date();
  const updated = await tx
    .update(table)
    .set({
      status: next,
      ...input.alsoSet,
      ...(next === "delivered" ? { deliveredAt: now, lastError: null, issues: [] } : {}),
      ...(next === "submitted" ? { submittedAt: doc.submittedAt ?? now } : {}),
      ...(next === "rejected" ? { issues, lastError: summary(issues.length ? issues : [{ message: "Rejected by the network." }]) } : {}),
    })
    // Guarded on the status we decided from, so two reports racing cannot both apply.
    .where(sql`${table.id} = ${doc.id} AND ${table.status} = ${doc.status}`)
    .returning({ id: table.id });
  if (updated.length === 0) return false;

  await recordEvent(tx, {
    tenantId,
    documentId: doc.id,
    status: next,
    message: next === "delivered" ? "Delivery confirmed by the provider." : next === "rejected" ? `Rejected by the network: ${summary(issues.length ? issues : [{ message: "no reason given" }])}` : "Accepted by the provider.",
    detail: { reported: report.status, ...input.detail },
  });
  return true;
}
