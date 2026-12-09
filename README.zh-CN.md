[English](README.md) | 简体中文

# Project Garden <img src="tools/paseo-plugin/assets/icon.png" width="48" height="48" alt="">

和 Claude Code、Codex 等 AI 代理一起，把软件从想法做到落地。技能指导规划和开发，命令 `pg` 按项目配置跑检查、合并和上线，Paseo 侧栏的「项目」页汇总进度和会话。完整说明见英文 [README.md](README.md)。

技能只有英文母版。会话按你说话的语言回复，按项目配置的 `language`（`zh` 或 `en`）写需求页、步骤正文和收件箱事项，中文项目的需求页用「原始需求 / 需求目标 / 不做范围 / 验收标准 / 技术路线」五段。

## 装
按所用的代理安装插件。
```
# Claude Code
/plugin marketplace add https://github.com/je00/paseo-projectgarden
/plugin install projectgarden@projectgarden
/plugin install write-docs@projectgarden

# Codex
codex plugin marketplace add https://github.com/je00/paseo-projectgarden
codex plugin add projectgarden@projectgarden
codex plugin add write-docs@projectgarden
```
### Paseo

看板花圃支持 Windows、Linux 和 macOS。Paseo 主机需要 Paseo 0.18.2 或更高版本、Python 3.9 或更高版本以及 Git。

上架后，在 Paseo 插件市场搜索「看板花圃」并安装。npm 包发布后，也可以在 Paseo 主机上直接安装。

```sh
paseo plugin install npm:paseo-projectgarden
```

也可以直接从公开 Git 仓库安装。

```sh
paseo plugin install https://github.com/je00/paseo-projectgarden --path tools/paseo-plugin
```

安装后，在「设置」的「侧栏」中启用「项目」。如果要安装托管的 `pg` 和技能，可打开「项目」页的安装窗口。设置和清理方式见[插件说明](tools/paseo-plugin/OVERVIEW.zh-CN.md)。单独安装 `pg` 见 [pgtool 说明](tools/pgtool/README.md)。

### 本地开发

在 Linux 和 macOS 上，克隆本仓库后运行 `./install.sh` 安装 `pg`、链接技能并安装或重载 Paseo 插件。如果 `pg` 或待安装的技能链接由 Paseo 托管，脚本会在写入前停下并提示清理。通过此脚本链接技能后，避免从代理插件市场重复安装。

Paseo 托管的工具链可用 `pg toolchain status` 查看安装位置，用 `pg uninstall --dry-run` 预览清理。默认保留本地计划数据。见 [托管工具链清理](tools/pgtool/README.md#managed-toolchain-cleanup)。

## 目录
- `plugins/projectgarden/` 包含 `projectgarden-rules`（项目规矩）、`dev-workflow`（一步一个会话）和 `commit-style`（提交说明）。
- `plugins/write-docs/`：插件，给 AI 会话写规矩、技能、提示词。
- `tools/pgtool/`：命令 `pg`。
- `tools/paseo-plugin/`：Paseo 插件，「项目」页和模型表。
- `spec/`：配置的 JSON Schema 和认法样例。

## 许可
Apache-2.0，全文见 `LICENSE`。
