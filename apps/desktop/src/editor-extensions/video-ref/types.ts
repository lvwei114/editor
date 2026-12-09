import type { FormattedText } from "@tau/editor";
import type { VideoOrigin, VideoSourceRef } from "@/types/video-source";

export interface VideoTimestampElement {
  type: "video-timestamp";
  time: number;
  /** 书签：只标一个时间点，不跟文字 */
  variant?: "bookmark";
  /** 该时间点的截图预览 */
  previewUrl?: string;
  source?: VideoSourceRef;
  origin?: VideoOrigin;
  children: FormattedText[];
}

export interface VideoScreenshotElement {
  type: "video-screenshot";
  url: string;
  time: number;
  caption: string;
  source?: VideoSourceRef;
  origin?: VideoOrigin;
  children: FormattedText[];
}

export type VideoRefElement = VideoTimestampElement | VideoScreenshotElement;

/** 插入方提供的来源；视频页在插入时间戳、截图与转录摘录时附上 */
export interface VideoRefStamp {
  source?: VideoSourceRef;
  origin?: VideoOrigin;
}

export const formatTimestamp = (time: number): string => {
  const totalSeconds = Number.isFinite(time) && time >= 0 ? Math.floor(time) : 0;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  return (hours > 0 ? [hours, minutes, seconds] : [minutes, seconds])
    .map(part => String(part).padStart(2, "0"))
    .join(":");
};

/** 旧数据的默认说明「视频截图 - mm:ss」与来源行重复，只在显示时省略，不改写数据 */
export const isLegacyScreenshotCaption = (caption: string) =>
  /^视频截图 - \d{1,2}(:\d{2}){1,2}$/.test(caption.trim());
