// fork: saved crews.
import type { Catalog } from "../../translate.ts";

const crews: Catalog = {
  Crews: "团队",
  Crew: "团队",
  "Crew: {name}": "团队：{name}",
  "Crew name": "团队名称",
  "New crew": "新建团队",
  "Edit crew": "编辑团队",
  "Delete crew": "删除团队",
  "Make a copy": "创建副本",
  "{name} copy": "{name}（副本）",
  "Delete crew {name}?": "删除团队 {name}？",
  "The first role owns the job and brings the others in itself.":
    "第一个角色是负责人，由它自行启动其他角色。",
  "Crews are not available on this host.": "此主机不支持团队。",
  "No saved crews yet.": "还没有保存的团队。",
  "Discard changes?": "放弃更改？",
  "This crew has unsaved edits.": "此团队有未保存的修改。",
  "Keep editing": "继续编辑",
  "Discard changes": "放弃更改",
  "This cannot be undone.": "此操作无法撤销。",
  "Team rules": "团队规则",
  Owner: "负责人",
  "Role {number}": "角色 {number}",
  "Runs in the chat you see": "在你看到的对话中运行",
  "Move up": "上移",
  "Move down": "下移",
  "Remove role": "移除角色",
  "Role handle": "角色标识",
  "Add role": "添加角色",
  Instructions: "指令",
  "Enter a handle.": "请输入标识。",
  "Use lowercase letters, digits and hyphens, up to 40.":
    "只能使用小写字母、数字和连字符，最多 40 个字符。",
  "Another role already uses this handle.": "其他角色已使用此标识。",
  Automatic: "自动",
  "Use automatic": "改为自动",
  "Automatic: the owner uses the default model.": "自动：负责人使用默认模型。",
  "Automatic: a different provider than the owner's, when one is available.":
    "自动：如有可用，使用与负责人不同的提供商。",
  "The owner's model is not available on this host, so the current model stays.":
    "此主机没有负责人的模型，因此保留当前模型。",
};

export default crews;
