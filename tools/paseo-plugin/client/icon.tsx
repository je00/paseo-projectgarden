// 项目小图标：跟 Paseo 会话栏同一个。服务端照 Paseo 的规则读图、用指纹自检（server/icons.ts），
// 这里照 shared/icons.ts iconDrawing 定怎么画：图片、原生端的 SVG（SDK 的 Icon），或首字色块；取图的时候、图画不出时也画色块。
// 也放时间轴、记想法入口的园艺图标（GardenGlyph）。
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactElement, useState } from "react";
import { Image, Platform, Text, View } from "react-native";
import type { Layers } from "../shared/board";
import { type GardenIcon, gardenSvg } from "../shared/garden-icons";
import { ICON_LETTER_COLOR, type IconEntry, iconColor, iconDrawing, iconLetter, iconRadius, letterSize, viewKey } from "../shared/icons";
import { useIconBytes, useIconList } from "./data";
import { useBoardContext } from "./parts";

/**
 * 园艺图标（shared/garden-icons.ts）：描边、淡填充都涂 color。插件的 { svg } 图标 Paseo 网页端、原生端都交给 react-native-svg 的 SvgXml 画
 * compact 是 11–16px 的精简版（侧栏行尾、悬浮菜单）。
 * （跟项目头像不同：头像是别人的任意 SVG，网页端退成图片；这几张是自己拼的、只有路径和矩形，两端都能直接画）。
 */
export function GardenGlyph({ icon, size, color, compact = false }: { icon: GardenIcon; size: number; color: string; compact?: boolean }) {
  return <Icon icon={{ svg: gardenSvg(icon, color, { compact }) }} size={size} color={color} />;
}

/** 首字色块：size 见方、四分之一圆角，首字（ICON_LETTER_COLOR）居中。 */
export function LetterIcon({ name, colorKey, size }: { name: string; colorKey: string; size: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: iconRadius(size),
        backgroundColor: iconColor(colorKey),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: ICON_LETTER_COLOR, fontSize: letterSize(size), fontWeight: "600", lineHeight: size }}>{iconLetter(name)}</Text>
    </View>
  );
}

function Drawn({ entry, project, size, letter }: { entry: IconEntry; project: string; size: number; letter: ReactElement }) {
  const drawing = iconDrawing(entry.mime, entry.svgOk, Platform.OS);
  const bytes = useIconBytes(project, drawing === "letter" ? null : entry.revision);
  const [broken, setBroken] = useState(null as string | null);
  const data = bytes.data;
  if (drawing === "letter" || !data || broken === entry.revision) return letter;
  if (drawing === "svg") return data.svg ? <Icon icon={{ svg: data.svg }} size={size} /> : letter;
  return (
    <Image
      accessibilityIgnoresInvertColors
      source={{ uri: `data:${data.mime};base64,${data.base64}` }}
      style={{ width: size, height: size }}
      onError={() => setBroken(entry.revision)}
    />
  );
}

/** 项目小图标。清单还没取到时按项目名和键画色块。 */
export function ProjectIcon({ project, size }: { project: string; size: number }) {
  const { data, hostId } = useBoardContext();
  return <ProjectIconOf project={project} size={size} data={data} hostId={hostId} />;
}

/** 看板页外面（侧栏进行中菜单）的项目小图标：看板数据、主机由调用方给。 */
export function ProjectIconOf({ project, size, data, hostId }: { project: string; size: number; data: Pick<Layers, "projects">; hostId: string }) {
  const list = useIconList();
  const entry = list.data?.icons.find((i) => i.project === project);
  const own = data.projects.find((p) => p.id === project);
  const name = entry?.name ?? own?.name ?? project;
  const colorKey = entry ? viewKey(entry.colorKey, hostId, entry.projectId ?? project) : (own?.key ?? project);
  const letter = <LetterIcon name={name} colorKey={colorKey} size={size} />;
  if (!entry?.mime) return letter;
  return <Drawn entry={entry} project={project} size={size} letter={letter} />;
}
