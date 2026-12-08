import { sendToChat } from "@/features/chat/chatSend";
import {
  preparePageChatSubmission,
  type ActivePageChatContext,
} from "@/services/active-page-chat-context";
import { getDatabaseConnection } from "@/services/command-context";
import type { MessageContentItem } from "@tau/shared";
import useSkillStore, { isSkillEnabled } from "@/stores/useSkillStore";
import { useStudyPreferences } from "./preferences";

export function attachGuidedReadingSkill(content: MessageContentItem[], chatId: string) {
  const folder = useStudyPreferences.getState().guidedReadingChats[chatId];
  if (!folder) return content;
  const { getSkillByFolderName, preferences } = useSkillStore.getState();
  const skill = getSkillByFolderName(folder);
  if (!skill || !isSkillEnabled(skill, preferences)) return content;
  const index = content.findIndex(item => item.type === "text");
  return content.map((item, i) =>
    i === index && item.type === "text" && !item.skills?.includes(folder)
      ? { ...item, skills: [...(item.skills ?? []), folder] }
      : item
  );
}

export function sendReadingPrompt(source: ActivePageChatContext, text: string, skill?: string) {
  const connection = getDatabaseConnection(source.databaseName);
  if (!connection) return Promise.resolve(false);
  return sendToChat({
    databaseName: source.databaseName,
    newConversation: !!skill,
    content: [{ type: "text", text, ...(skill ? { skills: [skill] } : {}) }],
    prepareSubmission: (content, chat) => {
      const submission = preparePageChatSubmission(content, chat, source, true, {
        explicitScope: connection,
      });
      if (!skill) return submission;
      const recordLineage = submission.onAccepted;
      submission.onAccepted = () => {
        recordLineage?.();
        useStudyPreferences.getState().markGuidedReadingChat(chat.id, skill);
      };
      return submission;
    },
  });
}
