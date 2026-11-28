import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { checkRateLimit, clientIpFrom } from "@/lib/rate-limit";
import {
  deletePushDeviceForUser,
  registerPushDeviceForUser,
} from "@/modules/push/queries";

const registerDeviceSchema = z.object({
  fcmToken: z.string().trim().min(20).max(4096),
  deviceType: z.enum(["mobile", "tablet", "desktop"]).default("desktop"),
  browser: z.string().trim().min(1).max(120).default("Unknown"),
  userAgent: z.string().trim().max(500).optional(),
});

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Non autorisé." }, { status: 401 });
  }

  const ip = clientIpFrom(request.headers) ?? "unknown";
  const rl = await checkRateLimit("LOGIN", `push-register:${session.user.id}:${ip}`);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Trop de requêtes. Veuillez réessayer dans un instant." },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400 });
  }

  const parsed = registerDeviceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Jeton ou métadonnées d'appareil invalides." }, { status: 400 });
  }

  const { fcmToken, deviceType, browser, userAgent } = parsed.data;

  const device = await registerPushDeviceForUser({
    userId: session.user.id,
    fcmToken,
    deviceType,
    browser,
    userAgent: userAgent ?? null,
  });

  return NextResponse.json({ ok: true, device });
}

export async function DELETE(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Non autorisé." }, { status: 401 });
  }

  const url = new URL(request.url);
  const id = url.searchParams.get("id")?.trim();
  const fcmToken = url.searchParams.get("token")?.trim();

  if (!id && !fcmToken) {
    return NextResponse.json({ error: "Identifiant d'appareil requis." }, { status: 400 });
  }

  const deleted = await deletePushDeviceForUser(session.user.id, {
    id,
    fcmToken,
  });
  if (deleted.count === 0) {
    return NextResponse.json({ error: "Appareil introuvable." }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
