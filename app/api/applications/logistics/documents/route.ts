import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { uploadPrivateApplicationDocument } from "@/lib/applications/documents";
import { isLogisticsDocumentType } from "@/lib/applications/logisticsValidation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }

    const formData = await request.formData();
    const rawFile = formData.get("file");
    const rawApplicationType = formData.get("applicationType");
    const rawDocumentType = formData.get("documentType");

    if (!(rawFile instanceof File)) {
      return NextResponse.json(
        { error: "Supporting document file is required." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    if (rawApplicationType !== "driver" && rawApplicationType !== "rider") {
      return NextResponse.json(
        { error: "A valid driver or rider application type is required." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    if (
      typeof rawDocumentType !== "string" ||
      !isLogisticsDocumentType(rawApplicationType, rawDocumentType)
    ) {
      return NextResponse.json(
        {
          error: "The document category is invalid for this application type.",
        },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const document = await uploadPrivateApplicationDocument({
      userId,
      applicationType: rawApplicationType,
      documentType: rawDocumentType,
      file: rawFile,
    });

    return NextResponse.json(
      { success: true, document },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error(
      "Logistics application document upload failed:",
      error instanceof Error ? error.message : "Unknown error",
    );

    return NextResponse.json(
      {
        error:
          "Unable to upload the document. Please check the file and try again.",
      },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
}
