import { NextResponse } from "next/server";
import { z } from "zod";
import { requireChatActor } from "@/modules/chat/auth";
import { handleChatRouteError } from "@/modules/chat/http";
import {
  createChatReport,
  listChatReports,
  reviewChatReport,
} from "@/modules/chat/service";

const createReportSchema = z.object({
  conversationId: z.string().min(1),
  messageId: z.string().optional().nullable(),
  reportedUserId: z.string().min(1),
  reason: z.string().trim().min(3).max(200),
  details: z.string().max(1000).optional().nullable(),
});

const reviewReportSchema = z.object({
  reportId: z.string().min(1),
  status: z.enum(["REVIEWED", "RESOLVED", "DISMISSED"]),
  resolutionNote: z.string().max(500).optional().nullable(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireChatActor();
    const url = new URL(request.url);
    const status = url.searchParams.get("status") as
      | "OPEN"
      | "REVIEWED"
      | "RESOLVED"
      | "DISMISSED"
      | null;
    const reports = await listChatReports(actor, status ?? undefined);
    return NextResponse.json({ reports });
  } catch (err) {
    return handleChatRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireChatActor();
    const body = await request.json();
    const parsed = createReportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Signalement invalide." }, { status: 400 });
    }
    const report = await createChatReport(actor, parsed.data);
    return NextResponse.json({ ok: true, report });
  } catch (err) {
    return handleChatRouteError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await requireChatActor();
    const body = await request.json();
    const parsed = reviewReportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Mise à jour du signalement invalide." }, { status: 400 });
    }
    const updated = await reviewChatReport(actor, parsed.data.reportId, {
      status: parsed.data.status,
      resolutionNote: parsed.data.resolutionNote,
    });
    return NextResponse.json({ ok: true, report: updated });
  } catch (err) {
    return handleChatRouteError(err);
  }
}
