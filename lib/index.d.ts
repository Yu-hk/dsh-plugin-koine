import type { Context } from '@deepseek-ai/cordis'

export interface KoineFdePluginConfig {
  /** 指定 Koine 仓库或内置目录路径，留空自动探测。 */
  koineRoot?: string
  /** 工作台监听端口（默认 4173，设为 0 自动分配空闲端口）。 */
  workbenchPort?: number
  /** 工作台数据目录，留空使用默认目录。 */
  dataDir?: string
  /** 插件加载时是否自动在后台拉起 Koine-FDE 本地 Web 工作台（默认 false，按需通过工具拉起）。 */
  autoStartWorkbench?: boolean
  /** 默认是否强调两段式会后签发护栏（默认 true）。 */
  enforcePostMeetingSignoff?: boolean
}

export declare const name: 'dsh-plugin-koine'
export declare const inject: readonly ['tools']
export declare function apply(ctx: Context, config?: KoineFdePluginConfig): Promise<void>
