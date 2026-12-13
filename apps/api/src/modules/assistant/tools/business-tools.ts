import type { Customer } from "@devsfleet/db";
import { z } from "zod";
import type { CustomersService } from "../../customers/customers.service.js";
import type { DayCloseService } from "../../day-close/day-close.service.js";
import {
  BranchInput,
  PANEL_PAGE_SIZE,
  SUMMARY_ROWS,
  clean,
  defineTool,
  money,
  plural,
  link,
  resolveBranch,
  type AssistantTool,
  type ToolContext,
} from "./tool.js";

export function businessTools(deps: { customers: CustomersService; dayClose: DayCloseService }): AssistantTool[] {
  const FindCustomers = z.object({
    query: z.string().trim().max(100).optional().describe("Words from the name, company, phone or email."),
    owingOnly: z.boolean().optional().describe("Only customers over their credit limit."),
    sortBy: z.enum(["name", "creditBalance", "createdAt"]).optional().describe("creditBalance lists who owes most first."),
  });
  type FindCustomersInput = z.infer<typeof FindCustomers>;

  const customersPage = (input: FindCustomersInput, page: number) =>
    deps.customers.list({
      q: input.query || undefined,
      overLimitOnly: input.owingOnly ?? false,
      includeInactive: false,
      sortBy: input.sortBy ?? (input.query ? "name" : "createdAt"),
      sortOrder: input.sortBy === "name" || (!input.sortBy && input.query) ? "asc" : "desc",
      page,
      pageSize: PANEL_PAGE_SIZE,
    } as never);

  const findCustomers = defineTool({
    name: "find_customers",
    description: "Find customers by name, company, phone or email, or list who owes the most. Shows balance owed and credit limit.",
    input: FindCustomers,
    permissions: ["customer:read"],
    step: "Looked up customers",
    topic: "customers",
    async run(input, ctx) {
      const { items, total } = await customersPage(input, 1);
      const lines = items
        .slice(0, SUMMARY_ROWS)
        .map((c) => `- ${clean(c.name, 60)}${c.company ? ` (${clean(c.company, 40)})` : ""} id:${c.id} · ${c.type} · owes ${money(c.creditBalance, ctx.currency)} of limit ${money(c.creditLimit)}${c.creditOnHold ? " · on hold" : ""}`);
      const subject = input.query ? `matching "${clean(input.query, 40)}"` : input.owingOnly ? "over their credit limit" : "";
      return {
        summary: total === 0 ? `No customers ${subject || "found"}.` : `${plural(total, "customer")} ${subject}:\n${lines.join("\n")}`,
        detail: plural(total, "customer"),
        result: total ? { kind: "customers", label: `Customers ${subject}`.trim(), query: input, itemIds: items.map((c) => c.id), total } : undefined,
      };
    },
    panel: {
      kind: "customers",
      async page(input, pageNo, ctx) {
        const { items, total } = await customersPage(input, pageNo);
        return {
          columns: [
            { key: "name", label: "Customer" },
            { key: "phone", label: "Phone" },
            { key: "owes", label: "Owes", align: "end" },
            { key: "limit", label: "Limit", align: "end" },
          ],
          rows: items.map((c: Customer) => ({
            id: c.id,
            name: clean(c.company ? `${c.name} (${c.company})` : c.name, 120),
            phone: c.phone,
            owes: money(c.creditBalance, ctx.currency),
            limit: money(c.creditLimit),
          })),
          total,
          href: link("/customers", {
            q: input.query,
            over: input.owingOnly ? "1" : undefined,
            sort: input.sortBy ?? (input.query ? "name" : undefined),
            dir: input.sortBy === "name" || (!input.sortBy && input.query) ? "asc" : input.sortBy ? "desc" : undefined,
          }),
        };
      },
    },
  });

  const GetCustomer = z.object({ customerId: z.string().uuid().describe("The customer's id, from find_customers.") });

  const getCustomer = defineTool({
    name: "get_customer",
    description: "One customer's account: what they have been invoiced, paid and returned, the balance owed, credit limit and loyalty points.",
    input: GetCustomer,
    permissions: ["customer:read"],
    step: "Opened a customer",
    topic: "customer accounts",
    async run(input, ctx) {
      const [customer, summary] = await Promise.all([deps.customers.findById(input.customerId), deps.customers.summary(input.customerId)]);
      return {
        summary: [
          `${clean(customer.name, 60)}${customer.company ? ` (${clean(customer.company, 40)})` : ""}, ${customer.type} customer, amounts in ${ctx.currency}:`,
          `- ${plural(summary.invoiceCount, "invoice")} totalling ${money(summary.invoiced)}; returned ${money(summary.returned)}; paid ${money(summary.paid)}`,
          `- balance owed ${money(summary.balance)}; credit limit ${money(customer.creditLimit)}${customer.creditOnHold ? "; account on hold" : ""}`,
          `- loyalty points ${customer.loyaltyPoints}`,
        ].join("\n"),
        detail: clean(customer.name, 40),
        result: {
          kind: "customer",
          label: clean(customer.name, 80),
          query: input,
          itemIds: [customer.id],
          total: null,
        },
      };
    },
    panel: {
      kind: "customer",
      async page(input, _page, ctx) {
        const [customer, summary] = await Promise.all([deps.customers.findById(input.customerId), deps.customers.summary(input.customerId)]);
        const row = (id: string, label: string, value: string) => ({ id, label, value });
        return {
          columns: [
            { key: "label", label: clean(customer.name, 60) },
            { key: "value", label: "", align: "end" },
          ],
          rows: [
            row("invoiced", `Invoiced (${summary.invoiceCount})`, money(summary.invoiced, ctx.currency)),
            row("returned", "Returned", money(summary.returned)),
            row("paid", "Paid", money(summary.paid)),
            row("balance", "Balance owed", money(summary.balance)),
            row("limit", "Credit limit", money(customer.creditLimit)),
            row("points", "Loyalty points", String(customer.loyaltyPoints)),
          ],
          total: 6,
          href: `/customers/${customer.id}`,
        };
      },
    },
  });

  const DayStatus = z.object({ branch: BranchInput.describe("The branch. Required when the user can see more than one.") });

  const dayBranch = (input: z.infer<typeof DayStatus>, ctx: ToolContext) =>
    resolveBranch(input.branch, ctx) ??
    (ctx.branches.length === 1 ? ctx.branches[0] : ctx.branches.find((b) => b.id === ctx.user.branchId));

  const dayCloseStatus = defineTool({
    name: "day_close_status",
    description: "Today's day at a branch: whether it is open or closed, sales so far, and the cash the drawer should hold. Also the last few closed days.",
    input: DayStatus,
    permissions: ["day_close:read"],
    step: "Checked the day",
    topic: "day close and cash",
    async run(input, ctx) {
      const branch = dayBranch(input, ctx);
      const recent = await deps.dayClose.list({ branchId: branch?.id, page: 1, pageSize: 5 });
      const history = (recent.items as Array<{ branchName: string; closingDate: string; status: string; totalSales: string | null; cashVariance: string | null }>).map(
        (d) => `- ${d.closingDate} ${clean(d.branchName, 30)}: ${d.status}${d.totalSales ? `, sales ${money(d.totalSales)}` : ""}${d.cashVariance && Number(d.cashVariance) !== 0 ? `, cash ${Number(d.cashVariance) > 0 ? "over" : "short"} by ${money(String(d.cashVariance).replace("-", ""))}` : ""}`,
      );
      if (!branch) {
        return {
          summary: `Recent days across branches, in ${ctx.currency}:\n${history.join("\n") || "- none recorded"}\nName a branch for today's live figures.`,
          detail: plural(recent.items.length, "day"),
        };
      }
      const today = (await deps.dayClose.preview({ branchId: branch.id, date: ctx.today })) as {
        status: string;
        totalSales?: string;
        expectedCash?: string;
        saleCount?: number;
      };
      return {
        summary: [
          `Today (${ctx.today}) at ${clean(branch.name, 40)}: ${today.status === "not_opened" ? "not opened yet" : today.status}, in ${ctx.currency}.`,
          today.totalSales !== undefined ? `- sales so far ${money(today.totalSales)}${today.saleCount !== undefined ? ` from ${plural(today.saleCount, "sale")}` : ""}` : null,
          today.expectedCash !== undefined ? `- cash the drawer should hold ${money(today.expectedCash)}` : null,
          "Recent days:",
          ...(history.length ? history : ["- none recorded"]),
        ]
          .filter(Boolean)
          .join("\n"),
        detail: today.status === "not_opened" ? "not opened" : today.status,
      };
    },
  });

  return [findCustomers, getCustomer, dayCloseStatus];
}
