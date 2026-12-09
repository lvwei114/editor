import type { VideoFrameSource } from "../../../../shared/video-frame-sampling";
import type { PiAgentRunOptions } from "@/services/piAgentRunner";
import useSettingStore from "@/stores/useSettingStore";
import { isLocalVideoMeta, isRemoteVideoMeta, type VideoMetaInfo } from "@/types/video-note";
import { isOnlineVideoSourceType, type VLResource } from "@/types/vibe-learning";
import { onlineVideoRef } from "@/types/online-video";

export type OrganizeVisionMode = "auto" | "describe" | "transcript";
export type OrganizeVisionRoute = "direct" | "describe" | "transcript";
export type VisionModel = Pick<PiAgentRunOptions, "model" | "provider" | "thinking">;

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

export function getOrganizeDescriptionModel(): VisionModel | undefined {
  const { llmProviders, llmUsageSettings } = useSettingStore.getState().setting;
  const slot = llmUsageSettings.videoNoteOrganizeVision;
  const provider = llmProviders.find(item => item.id === slot?.providerId);
  const model = provider?.models.find(item => item.id === slot?.modelId);
  if (provider && model && supportsImages(model))
    return { provider, model, thinking: slot?.thinkingLevel };
}

function fileSource(path?: string | null): VideoFrameSource | undefined {
  if (!path?.trim()) return;
  return /^https?:\/\//i.test(path) ? { kind: "http", url: path } : { kind: "local", path };
}

export function projectFrameSource(meta?: VideoMetaInfo): VideoFrameSource | undefined {
  if (!meta) return;
  if (isLocalVideoMeta(meta)) return fileSource(meta.filePath);
  if (isRemoteVideoMeta(meta)) return fileSource(meta.url);
  if (!meta.type) return;
  const ref = onlineVideoRef(meta);
  if (Object.keys(ref).length)
    return { kind: "online", providerId: meta.type, ref, title: meta.title };
}

export function notebookFrameSource(resource: VLResource): VideoFrameSource | undefined {
  if (resource.resourceType !== "video") return;
  const { sourceType, sourceMetaInfo, originalPath } = resource;
  if (sourceType && isOnlineVideoSourceType(sourceType)) {
    if (!sourceMetaInfo) return;
    try {
      const ref = onlineVideoRef(JSON.parse(sourceMetaInfo) as Record<string, unknown>);
      if (Object.keys(ref).length)
        return { kind: "online", providerId: sourceType, ref, title: resource.name };
    } catch {
      return;
    }
    return;
  }
  return fileSource(originalPath);
}
