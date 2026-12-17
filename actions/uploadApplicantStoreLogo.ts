"use server";

import { auth } from "@clerk/nextjs/server";
import { writeClient } from "@/sanity/lib/writeClient";

/**
 * Uploads a public store logo image asset to Sanity for an authenticated
 * vendor application form. Strictly restricted to store logos (public media).
 * Confidential verification evidence must NEVER use this action.
 */
export const uploadApplicantStoreLogo = async (file: File) => {
  const { userId } = await auth();
  if (!userId) {
    throw new Error("Please sign in to upload a store logo.");
  }

  if (!file || file.size === 0) {
    throw new Error("Store logo image is required.");
  }

  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!allowedTypes.includes(file.type.toLowerCase())) {
    throw new Error("Only JPG, PNG, and WEBP images are allowed for store logos.");
  }

  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Store logo must be less than 5MB.");
  }

  const asset = await writeClient.assets.upload("image", file);
  return { success: true, assetId: asset._id };
};
