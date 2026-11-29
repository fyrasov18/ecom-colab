import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { recordHeartbeat } from "@/modules/presence/service";

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Non autorisé." }, { status: 401 });
  }

  await recordHeartbeat(session.user.id);
  return new NextResponse(null, { status: 204 });
}
