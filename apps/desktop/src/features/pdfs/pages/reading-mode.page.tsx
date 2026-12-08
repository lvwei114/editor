import { appMessages } from "@/app/i18n/messages";
import { definePage } from "@/page/definePage";
import { ReadingModeView } from "../views/ReadingModeView";

export default definePage({
  key: "reading-mode",
  match: "single",
  label: appMessages.ref("page.readingMode"),
  params: {},
  component: ReadingModeView,
});
