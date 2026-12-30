// 「需求说明」末尾的「删除需求」（协议 shared/req-rm.ts，纯逻辑 client/req-rm.ts；文件名不跟它同名，免得 ./req-rm 认错）。链接和确认框是
// 跟删步共用的壳（client/rm-dialog.tsx）；这里只管哪些需求给入口、护栏、阻断码怎么说。删成后等看板重取完再 go({ project })：
// 桌面落到这个项目剩下的第一条需求，手机开项目页。
import type { Requirement } from "../shared/board";
import { reqRmPreviewRpc, reqRmRpc } from "../shared/req-rm";
import type { I18n } from "./i18n";
import { useLive } from "./livefeed";
import { useBoardContext } from "./parts";
import { planGuard, removable } from "./req-rm";
import { RmButton } from "./rm-dialog";
import { useRpcJob } from "./rpc";

/** 说明正文末尾的「删除需求」：没开工的需求才画。 */
export function ReqRmButton({ project, requirement }: { project: string; requirement: Requirement }) {
  const show = removable(requirement);
  const guard = useLive((live) => (show ? planGuard(live, project, requirement) : "none"));
  const { go } = useBoardContext();
  const preview = useRpcJob(reqRmPreviewRpc);
  const remove = useRpcJob(reqRmRpc);
  const req = requirement.req;
  if (!show) return null;
  return (
    <RmButton
      scope="requirement"
      project={project}
      id={req}
      title={requirement.title}
      guard={guard}
      preview={(lang) => preview({ project, req, lang })}
      remove={(rev, why, lang) => remove({ project, req, rev, why, lang })}
      blockerText={blockerText}
      landed={() => go({ project })}
    />
  );
}

function blockerText(i18n: I18n, code: string): string {
  if (code === "archived") return i18n.t("requirement.rm.archived");
  if (code === "started-steps") return i18n.t("requirement.rm.started");
  if (code === "external-dependents") return i18n.t("requirement.rm.external");
  return i18n.t("requirement.rm.otherBlocker", { code });
}
