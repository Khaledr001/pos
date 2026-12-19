import { hasPermission, resolvePlan, type AssistantResultKind, type AuthenticatedUser } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable, Logger } from "@nestjs/common";
import { z } from "zod";
import { CustomersService } from "../../customers/customers.service.js";
import { DayCloseService } from "../../day-close/day-close.service.js";
import { InventoryService } from "../../inventory/inventory.service.js";
import { ProductsService } from "../../products/products.service.js";
import { ReorderService } from "../../reorder/reorder.service.js";
import { ReportsService } from "../../reports/reports.service.js";
import { SalesService } from "../../sales/sales.service.js";
import type { LlmTool } from "../../ai/llm.types.js";
import { businessTools } from "./business-tools.js";
import { catalogTools } from "./catalog-tools.js";
import { salesTools } from "./sales-tools.js";
import { clean, type AssistantTool, type ToolContext, type ToolOutput } from "./tool.js";

/**
 * Every tool the assistant has, and the one place that decides which of them
 * a person gets.
 *
 * A tool is offered only when the person holds every permission the route it
 * stands in for would ask for, and the plan and the tenant's modules allow
 * it. The model never sees the others, so it cannot ask for them — and if it
 * names one anyway, `run` refuses it again, because the list the model was
 * shown is not the control.
 */
@Injectable()
export class AssistantToolsService {
  private readonly logger = new Logger(AssistantToolsService.name);
  readonly all: AssistantTool[];

  constructor(
    products: ProductsService,
    inventory: InventoryService,
    reorder: ReorderService,
    reports: ReportsService,
    sales: SalesService,
    customers: CustomersService,
    dayClose: DayCloseService,
  ) {
    this.all = [
      ...catalogTools({ products, inventory, reorder }),
      ...salesTools({ reports, sales }),
      ...businessTools({ customers, dayClose }),
    ];
  }

  /** The tools this person may use, as things stand now. */
  available(user: AuthenticatedUser, restaurant: boolean): AssistantTool[] {
    return this.all.filter((tool) => allowed(tool, user, restaurant));
  }

  /** The tools as the model sees them: a name, a description and a JSON Schema. */
  definitions(tools: AssistantTool[]): LlmTool[] {
    return tools.map((tool) => {
      const { $schema: _drop, ...parameters } = z.toJSONSchema(tool.input, { io: "input" }) as Record<string, unknown>;
      return { name: tool.name, description: tool.description, parameters };
    });
  }

  find(name: string): AssistantTool | undefined {
    return this.all.find((t) => t.name === name);
  }

  byKind(kind: AssistantResultKind): AssistantTool | undefined {
    return this.all.find((t) => t.panel?.kind === kind);
  }

  /**
   * Run one tool call from the model. Never throws: whatever goes wrong comes
   * back as text the model can read and act on ("No branch Sharjahh…"), and
   * as a failed step the person sees.
   */
  async run(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<{ tool?: AssistantTool; ok: boolean; output: ToolOutput }> {
    const tool = this.find(name);
    if (!tool || !allowed(tool, ctx.user, ctx.restaurant)) {
      // The name is the model's, echoed back to it: cleaned like any other text.
      return { ok: false, output: { summary: `The tool "${clean(name, 60)}" is not available to this user.`, detail: "not available" } };
    }
    const parsed = tool.input.safeParse(args);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
      return { tool, ok: false, output: { summary: `Invalid input for ${name}: ${issues}`, detail: "invalid input" } };
    }
    try {
      return { tool, ok: true, output: await tool.run(parsed.data, ctx) };
    } catch (error) {
      if (error instanceof AppError) {
        const refused = error.code === ERROR_CODES.INSUFFICIENT_PERMISSIONS;
        return {
          tool,
          ok: false,
          output: { summary: `${name} failed: ${error.message}`, detail: refused ? "not allowed" : "failed" },
        };
      }
      this.logger.error({ err: error, tool: name }, "Assistant tool failed");
      return { tool, ok: false, output: { summary: `${name} failed with an internal error. Do not retry it.`, detail: "failed" } };
    }
  }

  /**
   * Whether this person may still read the list a saved result came from.
   * Permissions and plan only: no list a person can tick rows in is
   * restaurant-only.
   */
  mayRead(kind: AssistantResultKind, user: AuthenticatedUser): boolean {
    const tool = this.byKind(kind);
    return Boolean(tool && allowed(tool, user, true));
  }

  /** Loads a page of a saved result for the panel, re-checking the tool is still allowed. */
  async panelPage(kind: AssistantResultKind, query: Record<string, unknown>, page: number, ctx: ToolContext) {
    const tool = this.byKind(kind);
    if (!tool?.panel) throw new AppError(ERROR_CODES.NOT_FOUND, "This result can't be shown.");
    if (!allowed(tool, ctx.user, ctx.restaurant)) {
      throw new AppError(ERROR_CODES.INSUFFICIENT_PERMISSIONS, "You no longer have access to this result.");
    }
    const parsed = tool.input.safeParse(query);
    if (!parsed.success) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "This result can no longer be loaded.");
    return tool.panel.page(parsed.data, page, ctx);
  }
}

function allowed(tool: AssistantTool, user: AuthenticatedUser, restaurant: boolean): boolean {
  if (!tool.permissions.every((p) => hasPermission(user.permissions, p))) return false;
  if (tool.feature && !resolvePlan(user.planId).features[tool.feature]) return false;
  if (tool.restaurantOnly && !restaurant) return false;
  return true;
}
