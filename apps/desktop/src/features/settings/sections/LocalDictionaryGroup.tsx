import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, SettingRow } from "@tau/ui";
import { dictionaryCommands, type DictionaryFile } from "@/commands/contracts/local-dictionary";
import { openExternal } from "@/commands";
import { withModule } from "@/commands/module-init";
import { useDictionaryI18n } from "@/components/LocalDictionary/i18n";
import { SettingsGroup } from "../components/SettingsGroup";

const queryKey = ["settings", "local-dictionary"];
export function LocalDictionaryGroup() {
  const { t } = useDictionaryI18n();
  const client = useQueryClient();
  const query = useQuery({
    queryKey,
    queryFn: () => withModule("local-dictionary", () => dictionaryCommands.status.call()),
    retry: false,
  });
  const change = useMutation({
    mutationFn: ([kind, action]: [DictionaryFile, "choose" | "remove"]) =>
      withModule("local-dictionary", () => dictionaryCommands.configure.call(kind, action)),
    onSuccess: status => {
      client.setQueryData(queryKey, status);
      void client.invalidateQueries({ queryKey: ["local-dictionary", "entry"] });
    },
  });
  const pending = query.isFetching || change.isPending;
  const error = change.error?.message || query.error?.message;
  return (
    <SettingsGroup title={t("title")} description={t("hint")}>
      {(["ecdict", "biology", "mdx", "mdd"] as const).map(kind => {
        const selected = query.data?.files[kind];
        const csv = kind === "ecdict" || kind === "biology";
        const label = selected ?? (csv ? t("builtIn") : t("none"));
        const issue = query.data?.errors[kind === "mdd" ? "mdx" : kind];
        return (
          <SettingRow
            key={kind}
            title={t(kind)}
            description={
              <>
                <span>
                  {query.data && (issue || selected ? `${label} · ${issue || t("ready")}` : label)}
                </span>
                {csv && (
                  <div>
                    {t(kind === "ecdict" ? "ecdictHint" : "biologyHint")}{" "}
                    <button
                      type="button"
                      className="text-accent underline"
                      onClick={() =>
                        void openExternal(
                          kind === "ecdict"
                            ? "https://github.com/skywind3000/ECDICT"
                            : "https://data.gov.tw/dataset/15213"
                        )
                      }
                    >
                      {t("getSource")}
                    </button>
                  </div>
                )}
              </>
            }
          >
            <Button
              variant="secondary"
              disabled={pending || (kind === "mdd" && !query.data?.files.mdx)}
              onClick={() => change.mutate([kind, "choose"])}
            >
              {t(selected ? "replace" : csv ? "override" : "choose")}
            </Button>
            {selected && (
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() => change.mutate([kind, "remove"])}
              >
                {t(csv ? "restore" : "remove")}
              </Button>
            )}
          </SettingRow>
        );
      })}
      {(pending || error) && (
        <div role="status" className="text-tau-meta text-ink-2 px-3">
          {pending ? t("loading") : `${t("failed")}：${error}`}
        </div>
      )}
    </SettingsGroup>
  );
}
