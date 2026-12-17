import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { hasPermission } from "@/lib/guards";
import { permissions } from "@/lib/permissions";
import {
  createPrivateDocumentSignedUrl,
  deleteStagedApplicationDocument,
} from "@/lib/applications/documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ documentId: string }> },
) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    }

    const { documentId } = await context.params;
    if (!UUID_REGEX.test(documentId)) {
      return NextResponse.json(
        { error: "Invalid document identifier." },
        { status: 400 },
      );
    }

    const canReviewAnyApplication = await hasPermission(
      permissions.approvals_view,
    );

    const signed = await createPrivateDocumentSignedUrl(
      documentId,
      userId,
      canReviewAnyApplication,
    );

    return NextResponse.json(signed, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unable to access document.";
    const status = message.includes("Unauthorized")
      ? 403
      : message.includes("not found")
        ? 404
        : 400;

    return NextResponse.json(
      { error: message },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ documentId: string }> },
) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    }

    const { documentId } = await context.params;
    if (!UUID_REGEX.test(documentId)) {
      return NextResponse.json(
        { error: "Invalid document identifier." },
        { status: 400 },
      );
    }

    await deleteStagedApplicationDocument(documentId, userId);

    return NextResponse.json(
      { success: true },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unable to remove document.";
    const status = message.includes("Unauthorized")
      ? 403
      : message.includes("not found")
        ? 404
        : 400;

    return NextResponse.json(
      { error: message },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
