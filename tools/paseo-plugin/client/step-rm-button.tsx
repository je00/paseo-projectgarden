// 步骤栏头右上的「删除」（协议 shared/step-rm.ts，纯逻辑 client/step-rm.ts；文件名不跟它同名，免得 ./step-rm 认错）。按钮和确认框是
// 跟删需求共用的壳（client/rm-dialog.tsx）；这里只管护栏、阻断码怎么说、删成后去哪。读看板那一行（步骤详情可能还没到）。
// 删成后桌面不跳（步骤栏自己顺延到视图的首个步骤或收起），手机回删之前记下的上级页（client/step-rm.ts landing）。
import type { StepRow } from "../shared/board";
import { stepRmPreviewRpc, stepRmRpc } from "../shared/step-rm";
import type { I18n } from "./i18n";
import { useLive } from "./livefeed";
import { useBoardContext } from "./parts";
import { RmButton } from "./rm-dialog";
import { useRpcJob } from "./rpc";
import { stepHome } from "./sections";
import { landing, stepGuard } from "./step-rm";

/** 栏头右上的「删除」：只给没开工的步（stepRemovable 由栏头判，不可删的不画这个组件）。 */
export function StepRmButton({ project, row }: { project: string; row: StepRow }) {
  const { data, compact, go } = useBoardContext();
  const parent = row.req ? (data.project_details.find((p) => p.id === project)?.requirements.find((r) => r.req === row.req) ?? null) : null;
  const guard = useLive((live) => stepGuard(live, project, row, parent));
  const preview = useRpcJob(stepRmPreviewRpc);
  const remove = useRpcJob(stepRmRpc);
  const step = row.step;
  // 删完 stepHome 就查不到了：照删之前这次渲染的记下
  const target = landing(compact, project, stepHome(data, project, step));
  return (
    <RmButton
      scope="step"
      project={project}
      id={step}
      title={row.name}
      guard={guard}
      preview={(lang) => preview({ project, step, lang })}
      remove={(rev, why, lang) => remove({ project, step, rev, why, lang })}
      blockerText={blockerText}
      landed={() => (target ? go(target) : undefined)}
    />
  );
}

function blockerText(i18n: I18n, code: string): string {
  if (code === "archived") return i18n.t("step.rm.archived");
  if (code === "started") return i18n.t("step.rm.started");
  if (code === "dependents") return i18n.t("step.rm.dependents");
  return i18n.t("requirement.rm.otherBlocker", { code });
}
