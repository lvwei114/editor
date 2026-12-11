export type OrganizeVisionMode = "auto" | "describe" | "transcript";
export type OrganizeVisionRoute = "direct" | "describe" | "transcript";

type ImageInput = { input?: readonly string[] };
export const supportsImages = (model?: ImageInput | null) =>
  model?.input?.includes("image") ?? false;

export function selectVisionRoute(
  mode: OrganizeVisionMode,
  organizer: ImageInput,
  description: ImageInput | undefined,
  hasVideo: boolean
): OrganizeVisionRoute {
  if (!hasVideo || mode === "transcript") return "transcript";
  if (mode === "auto" && supportsImages(organizer)) return "direct";
  if (supportsImages(description)) return "describe";
  return "transcript";
}
