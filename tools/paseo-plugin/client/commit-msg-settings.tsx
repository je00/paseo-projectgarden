import { SettingsAction, SettingsCard, SettingsRow, SettingsSection, SettingsSelect, useToast } from "@getpaseo/plugin/client/ui";
import { commitMsgModeSchema, type CommitMsgMode, type ProjectCommitMsgSetting } from "../shared/settings";
import { useProjectCommitMsgSet, useProjectCommitMsgShow } from "./data";
import { useI18n } from "./i18n";
import { problemText } from "./problem";

export function ProjectCommitMsgSettings() {
  const i18n = useI18n();
  const show = useProjectCommitMsgShow();
  const error = problemText(i18n, show.data?.error) ?? show.error?.message;
  const projects = show.data?.projects ?? [];
  if (!show.isPending && !error && !projects.length) return null;

  return (
    <SettingsSection title={i18n.t("general.commitMsg.title")}>
      <SettingsCard>
        {show.isPending ? <SettingsRow label={i18n.t("general.commitMsg.reading")} /> : null}
        {error ? (
          <SettingsAction label={error} actionLabel={i18n.t("general.commitMsg.retry")} onPress={() => void show.refetch()} />
        ) : null}
        {projects.map((project) => <ProjectCommitMsgRow key={project.project} project={project} />)}
      </SettingsCard>
    </SettingsSection>
  );
}

function ProjectCommitMsgRow({ project }: { project: ProjectCommitMsgSetting }) {
  const i18n = useI18n();
  const toast = useToast();
  const set = useProjectCommitMsgSet();
  const save = (mode: CommitMsgMode) => {
    set.mutate({ project: project.project, mode }, {
      onSuccess: (result) => {
        if (result.ok) toast.show(i18n.t("general.commitMsg.saved", { project: project.name }), { variant: "success" });
      },
    });
  };
  const error = problemText(i18n, set.data?.error ?? project.error) ?? set.error?.message;
  const hint = project.hasOverrides ? i18n.t("general.commitMsg.overrides") : undefined;
  if (project.mode === null) return <SettingsRow label={project.name} error={error} />;

  const retry = error && set.variables;
  return (
    <>
      <SettingsSelect
        label={project.name}
        hint={hint}
        error={retry ? null : error}
        value={set.isPending ? set.variables?.mode ?? project.mode : project.mode}
        options={commitMsgModeSchema.options.map((mode) => ({ value: mode, label: i18n.t(`general.commitMsg.${mode}`) }))}
        disabled={set.isPending}
        onValueChange={(mode) => { if (mode !== project.mode) save(mode); }}
      />
      {retry ? (
        <SettingsAction
          label={error}
          actionLabel={i18n.t("general.commitMsg.retry")}
          disabled={set.isPending}
          onPress={() => save(retry.mode)}
        />
      ) : null}
    </>
  );
}
