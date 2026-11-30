import { validProjectKind } from './wires'
import type { ProjectFields, ProjectKind } from './wires'

/** Read only a recognized explicit category, without changing the signed wire. */
export function explicitProjectKind(project: { kind?: unknown }): ProjectKind | undefined {
  return validProjectKind(project.kind) ? project.kind : undefined
}

const tagsByKind = {
  tool: ['tool', 'ツール', 'app', 'アプリ', 'library', 'ライブラリ', '工具', '应用', '应用程序', '库'],
  art: ['illustration', 'イラスト', 'art', 'アート', 'music', '音楽', 'novel', '小説', '插画', '音乐', '艺术', '小说'],
  game: ['game', 'ゲーム', '游戏'],
} as const

export function projectKind(project: Pick<ProjectFields, 'gameUrl' | 'tags'> & { kind?: unknown }): ProjectKind | undefined {
  const explicit = explicitProjectKind(project)
  if (explicit) return explicit
  if (project.gameUrl) return 'game'
  const tags = new Set(project.tags.map(tag => tag.trim().toLowerCase()))
  return (['tool', 'art', 'game'] as const).find(kind => tagsByKind[kind].some(tag => tags.has(tag)))
}
