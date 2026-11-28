import { NextResponse } from "next/server";
import { ChatError } from "./auth";

export function handleChatRouteError(err: unknown) {
  if (err instanceof ChatError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error("[chat] Unexpected error", {
    error: err instanceof Error ? err.message : "Unknown error",
  });
  return NextResponse.json({ error: "Erreur interne du serveur." }, { status: 500 });
}
