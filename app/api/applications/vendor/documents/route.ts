import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { uploadPrivateApplicationDocument } from "@/lib/applications/documents";
import { isVendorDocumentType } from "@/lib/applications/vendorValidation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    }

    const formData = await request.formData();
    const rawFile = formData.get("file");
    const rawDocType = formData.get("documentType");

    if (!(rawFile instanceof File)) {
      return NextResponse.json(
        { error: "Supporting document file is required." },
        { status: 400 },
      );
    }

    if (typeof rawDocType !== "string" || !isVendorDocumentType(rawDocType)) {
      return NextResponse.json(
        { error: "A valid vendor document category is required." },
        { status: 400 },
      );
    }

    const document = await uploadPrivateApplicationDocument({
      userId,
      applicationType: "vendor",
      documentType: rawDocType,
      file: rawFile,
    });

    return NextResponse.json(
      { success: true, document },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to upload document.";
    return NextResponse.json(
      { error: message },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
}
