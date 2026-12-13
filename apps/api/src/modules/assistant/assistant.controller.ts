import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { Audited, RequirePermissions } from "../../common/decorators/index.js";
import { zodPipe } from "../../common/pipes/zod-validation.pipe.js";
import { AssistantService } from "./assistant.service.js";
import {
  FeedbackSchema,
  RenameChatSchema,
  ResultPageSchema,
  RunEventsQuerySchema,
  SendMessageSchema,
  UpdateAssistantSettingsSchema,
  type FeedbackDto,
  type RenameChatDto,
  type ResultPageDto,
  type RunEventsQueryDto,
  type SendMessageDto,
  type UpdateAssistantSettingsDto,
} from "./dto.js";

/**
 * The back-office assistant. Every route needs `assistant:use`; what the
 * assistant can then read depends on the person's other permissions, which
 * its tools check one by one.
 */
@ApiTags("assistant")
@Controller("assistant")
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Get("usage")
  @RequirePermissions("assistant:use")
  @ApiOperation({ summary: "Whether the assistant is available, and how much of this month's allowance is left" })
  usage() {
    return this.assistant.usage();
  }

  @Get("settings")
  @RequirePermissions("settings:read")
  @ApiOperation({ summary: "The assistant's tenant setting and allowance" })
  settings() {
    return this.assistant.settings();
  }

  @Patch("settings")
  @RequirePermissions("settings:write")
  @Audited("tenants", "update")
  @ApiOperation({ summary: "Switch the assistant on or off for the business" })
  updateSettings(@Body(zodPipe(UpdateAssistantSettingsSchema)) dto: UpdateAssistantSettingsDto) {
    return this.assistant.updateSettings(dto);
  }

  @Get("chats")
  @RequirePermissions("assistant:use")
  @ApiOperation({ summary: "My recent chats" })
  listChats() {
    return this.assistant.listChats();
  }

  @Post("chats")
  @RequirePermissions("assistant:use")
  @ApiOperation({ summary: "Start a chat" })
  createChat() {
    return this.assistant.createChat();
  }

  @Get("chats/:id")
  @RequirePermissions("assistant:use")
  @ApiOperation({ summary: "A chat and its messages" })
  getChat(@Param("id", ParseUUIDPipe) id: string) {
    return this.assistant.getChat(id);
  }

  @Patch("chats/:id")
  @RequirePermissions("assistant:use")
  @ApiOperation({ summary: "Rename a chat" })
  renameChat(@Param("id", ParseUUIDPipe) id: string, @Body(zodPipe(RenameChatSchema)) dto: RenameChatDto) {
    return this.assistant.renameChat(id, dto);
  }

  @Delete("chats/:id")
  @RequirePermissions("assistant:use")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a chat" })
  deleteChat(@Param("id", ParseUUIDPipe) id: string): Promise<void> {
    return this.assistant.deleteChat(id);
  }

  @Post("chats/:id/messages")
  @RequirePermissions("assistant:use")
  @ApiOperation({ summary: "Ask something; the reply streams on the run's event stream" })
  send(@Param("id", ParseUUIDPipe) id: string, @Body(zodPipe(SendMessageSchema)) dto: SendMessageDto) {
    return this.assistant.send(id, dto);
  }

  @Post("chats/:id/stop")
  @RequirePermissions("assistant:use")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Stop the reply being written" })
  stop(@Param("id", ParseUUIDPipe) id: string) {
    return this.assistant.stop(id);
  }

  @Get("runs/:id/events")
  @RequirePermissions("assistant:use")
  @ApiOperation({ summary: "A reply as it is written, as server-sent events; resume with ?after=<last id>" })
  events(
    @Param("id", ParseUUIDPipe) id: string,
    @Query(zodPipe(RunEventsQuerySchema)) query: RunEventsQueryDto,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    return this.assistant.streamEvents(id, query.after, req, res);
  }

  @Get("results/:id")
  @RequirePermissions("assistant:use")
  @ApiOperation({ summary: "A page of a result, loaded fresh" })
  result(@Param("id", ParseUUIDPipe) id: string, @Query(zodPipe(ResultPageSchema)) query: ResultPageDto) {
    return this.assistant.result(id, query.page);
  }

  @Post("messages/:id/feedback")
  @RequirePermissions("assistant:use")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Rate a reply" })
  feedback(@Param("id", ParseUUIDPipe) id: string, @Body(zodPipe(FeedbackSchema)) dto: FeedbackDto) {
    return this.assistant.feedback(id, dto);
  }
}
